//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Web Audio graph, procedural effects, output latency and scheduled replay playback.
//-------------------------------------------------------------------------------------------------

import { FUEL_LOW_PCM_BASE64, STRUCTURE_LOW_PCM_BASE64 } from './alarms.js';
import { GRAVEL_PCM_BASE64 } from './gravel.js';
import { clamp, lerp, seeded } from '../game/math.js';
import { sampleReplayAt } from '../replay/sample.js';

let soundEnabled = true;

//-------------------------------------------------------------------------------------------------
function toggleSound ()
{
    soundEnabled = !soundEnabled;
    if ( soundEnabled )
    {
        audioInit();
    }
    else
    {
        stopGameAudio();
    }
}
let audioContext;
let engineGain;
let rcsGain;
let master;
let noiseBuffer;
let effectBuffers;
let mainAudioTarget = false;
let rcsAudioTarget  = false;
const activeEffects = new Set();
// Count actual overlapping playback intervals rather than all scheduled
// sources: replay/export can schedule sounds in advance. Never steal or
// restart an existing voice; a fifth concurrent footfall is discarded.
const MAX_FOOT_VOICES = 4;
const footVoices      = new Map();

//-------------------------------------------------------------------------------------------------
function footVoiceAvailable ( start, end )
{
    for ( const [ source, voice ] of footVoices )
    {
        if ( voice.end <= audioContext.currentTime )
        {
            footVoices.delete ( source );
        }
    }
    const overlapping = [ ...footVoices.values() ].filter ( voice => voice.start < end && voice.end > start );
    if ( overlapping.length < MAX_FOOT_VOICES )
    {
        return true;
    }
    const checks = [ start, ...overlapping.filter ( voice => voice.start > start ).map ( voice => voice.start ) ];
    return checks.every ( time => overlapping.filter ( voice => voice.start <= time && time < voice.end ).length < MAX_FOOT_VOICES );
}

//-------------------------------------------------------------------------------------------------
function makeNoise ()
{
    // Sound settings and device sample rate must not consume the flight's random draws.

    const random = seeded ( 0x73c24a );
    const length = audioContext.sampleRate * 2;
    const buffer = audioContext.createBuffer ( 1, length, audioContext.sampleRate );
    const data   = buffer.getChannelData ( 0 );
    for ( let i = 0; i < length; i++ )
    {
        data [ i ] = random() * 2 - 1;
    }
    return buffer;
}

//-------------------------------------------------------------------------------------------------
function noiseLoop ( frequency, type )
{
    const sourceNode       = audioContext.createBufferSource();
    sourceNode.buffer      = noiseBuffer;
    sourceNode.loop        = true;
    const filter           = audioContext.createBiquadFilter();
    filter.type            = type;
    filter.frequency.value = frequency;
    filter.Q.value         = .7;
    const gain             = audioContext.createGain();
    gain.gain.value        = 0;
    sourceNode.connect ( filter ).connect ( gain ).connect ( master );
    sourceNode.start();
    return gain;
}

//-------------------------------------------------------------------------------------------------
// The embedded recordings use signed 16-bit little-endian mono samples.

const PCM_SAMPLE_RATE = 24000;

function decodePcm ( encoded, gain = 1 )
{
    const bytes       = atob ( encoded );
    const sampleCount = bytes.length / 2;
    const samples     = new Float32Array ( sampleCount );
    for ( let i = 0; i < sampleCount; i++ )
    {
        const sample = bytes.charCodeAt ( 2 * i ) | ( bytes.charCodeAt ( 2 * i + 1 ) << 8 );
        samples [ i ] = ( sample >= 32768 ? sample - 65536 : sample ) * gain / 32768;
    }
    return samples;
}

//-------------------------------------------------------------------------------------------------
// Each buffer holds one pair so the recorder can schedule the next after a pause.
// Keep the levels low enough for the two alarms to sound together.

function makeWarningBuffer ( encoded )
{
    const samples = decodePcm ( encoded, .014 );
    const buffer  = audioContext.createBuffer ( 1, samples.length, PCM_SAMPLE_RATE );
    buffer.getChannelData ( 0 ).set ( samples );
    return buffer;
}

//-------------------------------------------------------------------------------------------------
function makeGravelBuffer ( pitchScale = 1, playbackRate = 1, attackSeconds = .190 )
{
    const samples     = decodePcm ( GRAVEL_PCM_BASE64 );
    const sampleCount = samples.length;
    const sampleRate  = PCM_SAMPLE_RATE;
    const outputRate  = Math.round ( sampleRate * playbackRate );

    // Stretch the recorded gravel with overlapping grains, and lower the
    // grain playback pitch substantially for a deep, subdued stone texture.
    const length    = Math.round ( .680 * sampleRate );
    const buffer    = audioContext.createBuffer ( 1, length, outputRate );
    const output    = buffer.getChannelData ( 0 );
    const mixed     = new Float32Array ( length );
    const weights   = new Float32Array ( length );
    const halfGrain = Math.round ( .018 * sampleRate );
    const grainStep = Math.round ( .010 * sampleRate );
    const pitch     = .45 * pitchScale;
    for ( let center = 0; center < length + halfGrain; center += grainStep )
    {
        const sourceCenter = Math.round ( center * ( sampleCount - 1 ) / ( length - 1 ) );
        for ( let j = -halfGrain; j <= halfGrain; j++ )
        {
            const i        = center + j;
            const position = sourceCenter + j * pitch;
            const offset   = Math.floor ( position );
            if ( i < 0 || i >= length || offset < 0 || offset >= sampleCount - 1 )
            {
                continue;
            }
            const weight = .5 + .5 * Math.cos ( Math.PI * j / halfGrain );
            mixed [ i ] += lerp ( samples [ offset ], samples [ offset + 1 ], position - offset ) * weight;
            weights [ i ] += weight;
        }
    }
    // Shape the attack in playback seconds. The release follows the recorded
    // waveform so it shortens naturally when the pitch rises.
    const attack  = Math.round ( attackSeconds * outputRate );
    const release = Math.round ( .360 * sampleRate );
    const smooth  = x =>
    {
        x = clamp ( x, 0, 1 );
        return x * x * ( 3 - 2 * x );
    };
    const random        = seeded ( 0x67e149 );
    const lowpassWeight = 1 - Math.exp ( -2 * Math.PI * 340 * pitchScale / sampleRate );
    const bassWeight    = 1 - Math.exp ( -2 * Math.PI * 60 * pitchScale / sampleRate );
    let low1            = 0;
    let low2            = 0;
    let bass            = 0;
    let noise1          = 0;
    let noise2          = 0;
    let noiseBass       = 0;
    for ( let i = 0; i < length; i++ )
    {
        const sample = weights [ i ] > 1e-6 ? mixed [ i ] / weights [ i ] : 0;
        low1 += lowpassWeight * ( sample - low1 );
        low2 += lowpassWeight * ( low1 - low2 );
        bass += bassWeight * ( low2 - bass );
        // Soft saturation levels the recording's brief impact transient.
        const gravel = .029 * Math.tanh ( 15 * ( low2 - .75 * bass ) );
        const white  = random() * 2 - 1;
        noise1 += lowpassWeight * ( white - noise1 );
        noise2 += lowpassWeight * ( noise1 - noise2 );
        noiseBass += bassWeight * ( noise2 - noiseBass );
        const noise = .235 * ( noise2 - .70 * noiseBass );
        const fade  = smooth ( i / attack ) * smooth ( ( length - 1 - i ) / release );
        // The playback voice scales this quiet buffer by the actual impact.
        output [ i ] = clamp ( .55 * ( gravel + noise ) * fade, -1, 1 );
    }
    return buffer;
}

//-------------------------------------------------------------------------------------------------
// A pump ratchet clicks once and the pawl settles back 21 ms later. Round off the attack
// and filter the bright edge of the metal contacts before mixing with the flight sounds.

function makePumpBuffer ()
{
    const sampleRate   = audioContext.sampleRate;
    const buffer       = audioContext.createBuffer ( 1, Math.ceil ( .080 * sampleRate ), sampleRate );
    const output       = buffer.getChannelData ( 0 );
    const noise        = noiseBuffer.getChannelData ( 0 );
    const filterWeight = 1 - Math.exp ( -2 * Math.PI * 2400 / sampleRate );
    let filtered       = 0;
    for ( let i = 0; i < output.length; i++ )
    {
        const time        = i / sampleRate;
        const turn        = 2 * Math.PI * time;
        const click       = ( .095 * noise [ i ] + .048 * Math.sin ( 1840 * turn ) ) * Math.exp ( -time / .003 );
        const body        = .046 * Math.sin ( 630 * turn ) * Math.exp ( -time / .012 );
        const delay       = Math.max ( 0, time - .021 );
        const returnKnock = ( .038 * Math.sin ( 2 * Math.PI * 390 * delay ) + .04 * noise [ i ] )
            * Math.min ( 1, delay / .002 ) * Math.exp ( -delay / .006 );
        const envelope    = Math.min ( 1, time / .0015, ( output.length - 1 - i ) / ( .008 * sampleRate ) );
        filtered += filterWeight * ( click + body + returnKnock - filtered );
        output [ i ] = .5 * filtered * envelope;
    }
    return buffer;
}

//-------------------------------------------------------------------------------------------------
// One return stroke of a socket wrench. The pawl moves faster across the middle
// teeth before the socket locks with a lower, heavier knock.

function makeWrenchBuffer ()
{
    const sampleRate = audioContext.sampleRate;
    const buffer     = audioContext.createBuffer ( 1, Math.ceil ( .200 * sampleRate ), sampleRate );
    const output     = buffer.getChannelData ( 0 );
    const noise      = noiseBuffer.getChannelData ( 0 );
    const strikes    = [ 0, .032, .054, .071, .088, .110, .148 ];
    for ( const [ index, start ] of strikes.entries() )
    {
        const lock      = index === strikes.length - 1;
        const offset    = Math.round ( start * sampleRate );
        const end       = Math.min ( output.length, offset + Math.round ( .052 * sampleRate ) );
        const strength  = lock ? 1 : .64 + .22 * Math.sin ( Math.PI * index / ( strikes.length - 1 ) );
        const frequency = lock ? 530 : 1030;
        for ( let i = offset; i < end; i++ )
        {
            const time     = ( i - offset ) / sampleRate;
            const turn     = 2 * Math.PI * time;
            const envelope = Math.min ( 1, time / .0005, ( end - 1 - i ) / ( .006 * sampleRate ) );
            const click    = ( .006 * noise [ i ] + .003 * Math.sin ( 3580 * turn ) ) * Math.exp ( -time / .003 );
            const ring     = .004 * Math.sin ( 2250 * turn ) * Math.exp ( -time / .007 );
            const body     = .005 * Math.sin ( frequency * turn ) * Math.exp ( -time / ( lock ? .014 : .009 ) );
            output [ i ]  += strength * envelope * ( click + ring + body );
        }
    }
    return buffer;
}

//-------------------------------------------------------------------------------------------------
// Use the same smooth edges for the landing beep and refuelling tones.

function toneSample ( index, length, sampleRate, frequency, fadeSeconds )
{
    const edge     = Math.min ( 1, Math.min ( index, length - 1 - index ) / ( fadeSeconds * sampleRate ) );
    const envelope = edge * edge * ( 3 - 2 * edge );
    return envelope * Math.sin ( 2 * Math.PI * frequency * ( index / sampleRate ) );
}

//-------------------------------------------------------------------------------------------------
// Pre-render all effects at initialization, never during a collision.

function makeEffectBuffer ( type )
{
    if ( type === "foot" )
    {
        return makeGravelBuffer();
    }
    if ( type === "refuel" )
    {
        return makePumpBuffer();
    }
    if ( type === "repair" )
    {
        return makeWrenchBuffer();
    }
    const durations = {
        contact:        .19,
        crash:          .72,
        land:           .250,
        refuelComplete: .240
    };
    const duration   = durations [ type ];
    const sampleRate = audioContext.sampleRate;
    const buffer     = audioContext.createBuffer ( 1, Math.ceil ( duration * sampleRate ), sampleRate );
    const output     = buffer.getChannelData ( 0 );
    const noise      = noiseBuffer.getChannelData ( 0 );
    let x1           = 0;
    let x2           = 0;
    let y1           = 0;
    let y2           = 0;
    let b0           = 0;
    let b1           = 0;
    let b2           = 0;
    let a1           = 0;
    let a2           = 0;
    const fade       = ( t, attack, release ) => Math.min ( 1, t / attack, Math.max ( 0, ( duration - t ) / release ) );
    for ( let i = 0; i < output.length; i++ )
    {
        const t           = i / sampleRate;
        const noiseSample = noise [ i % noise.length ];
        if ( type === "land" )
        {
            // Apollo's 2,475 Hz Quindar end-of-transmission tone.

            output [ i ] = .022 * toneSample ( i, output.length, sampleRate, 2475, .004 );
        }
        else if ( type === "refuelComplete" )
        {
            // A 70 ms low tone, 60 ms of silence and a 110 ms high tone.

            const firstLength = Math.round ( .070 * sampleRate );
            const secondStart = Math.round ( .130 * sampleRate );
            if ( i < firstLength )
            {
                output [ i ] = .022 * .65 * toneSample ( i, firstLength, sampleRate, 1650, .008 );
            }
            else if ( i >= secondStart )
            {
                output [ i ] = .022 * .65 * toneSample ( i - secondStart, output.length - secondStart, sampleRate, 2200, .008 );
            }
        }
        else
        {
            // Pre-render the existing swept filters/envelopes using a biquad.
            // Updating the coefficients every 16 samples avoids per-event DSP.
            const crash = type === "crash";
            if ( i % 16 === 0 )
            {
                const frequency = crash
                    ? 2300 * Math.pow ( 80 / 2300, clamp ( t / .65, 0, 1 ) )
                    : 2200 * Math.pow ( 490 / 2200, clamp ( t / .15, 0, 1 ) );
                const angularFrequency = 2 * Math.PI * Math.min ( sampleRate * .45, frequency ) / sampleRate;
                const cosine           = Math.cos ( angularFrequency );
                const alpha            = Math.sin ( angularFrequency ) / ( 2 * ( crash ? .707 : .9 ) );
                const denominator      = 1 + alpha;
                b0                     = ( crash ? ( 1 - cosine ) / 2 : alpha ) / denominator;
                b1                     = crash ? ( 1 - cosine ) / denominator : 0;
                b2                     = crash ? b0 : -b0;
                a1                     = -2 * cosine / denominator;
                a2                     = ( 1 - alpha ) / denominator;
            }
            const filtered = b0 * noiseSample + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2             = x1;
            x1             = noiseSample;
            y2             = y1;
            y1             = filtered;
            const envelope = crash
                ? .8 * Math.pow ( .001 / .8, clamp ( t / .70, 0, 1 ) )
                : Math.pow ( .001, clamp ( t / .17, 0, 1 ) );
            output [ i ] = clamp ( filtered * envelope * fade ( t, .001, .008 ), -1, 1 );
        }
    }
    return buffer;
}

//-------------------------------------------------------------------------------------------------
function audioInit ()
{
    if ( !soundEnabled )
    {
        return;
    }
    try
    {
        if ( !audioContext || audioContext.state === "closed" )
        {
            activeEffects.clear();
            footVoices.clear();
            mainAudioTarget = rcsAudioTarget = false;

            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if ( !AudioContext )
            {
                return;
            }
            try
            {
                audioContext = new AudioContext (
                {
                    latencyHint: "interactive"
                } );
            }
            catch ( _ )
            {
                audioContext = new AudioContext();
            }
            master            = audioContext.createGain();
            master.gain.value = .45;
            master.connect ( audioContext.destination );
            noiseBuffer   = makeNoise();
            effectBuffers = {};
            for ( const type of [ "foot", "contact", "crash", "land", "refuel", "refuelComplete", "repair" ] )
            {
                effectBuffers [ type ] = makeEffectBuffer ( type );
            }
            effectBuffers.fuelLow      = makeWarningBuffer ( FUEL_LOW_PCM_BASE64 );
            effectBuffers.structureLow = makeWarningBuffer ( STRUCTURE_LOW_PCM_BASE64 );

            // A stone striking the lander uses the same gravel as the hull, one
            // semitone above the original double-speed cue with a 55 ms attack.

            effectBuffers.hull         = makeGravelBuffer ( 1.25 );
            effectBuffers.rock         = makeGravelBuffer ( 1.25, 2 * 2 ** ( 1 / 12 ), .055 );
            effectBuffers.wreckage     = effectBuffers.hull;
            effectBuffers.wreckageFoot = effectBuffers.foot;
            engineGain                 = noiseLoop ( 135, "lowpass" );
            rcsGain                    = noiseLoop ( 1700, "bandpass" );
        }
        if ( audioContext.state === "suspended" || audioContext.state === "interrupted" )
        {
            audioContext.resume().catch ( () =>
            {} );
        }
    }
    catch ( _ )
    {
        // Creating a context can succeed even when the device rejects a later node.
        // Discard the partial graph so the next user gesture can retry from scratch.

        const failedContext = audioContext;
        audioContext = master = engineGain = rcsGain = noiseBuffer = effectBuffers = null;
        try
        {
            failedContext?.close().catch ( () => {} );
        }
        catch ( _ )
        {}
    }
}

//-------------------------------------------------------------------------------------------------
function audioReady ()
{
    return !!( soundEnabled && audioContext && audioContext.state === "running" && effectBuffers && master );
}

//-------------------------------------------------------------------------------------------------
function audioUpdate ( main, rcs, when )
{
    if ( !audioContext || !engineGain || !rcsGain )
    {
        return;
    }
    const start = Math.max ( audioContext.currentTime, Number.isFinite ( when ) ? when : audioContext.currentTime );
    main        = !!( soundEnabled && main );
    rcs         = !!( soundEnabled && rcs );
    // Preserve the responsive main-engine envelope; the smaller attitude
    // thrusters use a quieter, softer swell and a gradual release. Scheduling
    // transitions only keeps rapid pulses continuous without gain resets.
    if ( main !== mainAudioTarget )
    {
        engineGain.gain.setTargetAtTime ( main ? .64 : 0, start, main ? .007 : .022 );
        mainAudioTarget = main;
    }
    if ( rcs !== rcsAudioTarget )
    {
        rcsGain.gain.setTargetAtTime ( rcs ? .024 : 0, start, rcs ? .035 : .065 );
        rcsAudioTarget = rcs;
    }
}

//-------------------------------------------------------------------------------------------------
function stopEngineAudio ()
{
    if ( !audioContext || !engineGain || !rcsGain )
    {
        return;
    }
    const now = audioContext.currentTime;
    for ( const node of [ engineGain, rcsGain ] )
    {
        const gain = node.gain;
        try
        {
            if ( typeof gain.cancelAndHoldAtTime === "function" )
            {
                gain.cancelAndHoldAtTime ( now );
            }
            else
            {
                gain.cancelScheduledValues ( now );
            }
        }
        catch ( _ )
        {
            gain.cancelScheduledValues ( now );
        }
        gain.setTargetAtTime ( 0, now, .012 );
    }
    mainAudioTarget = rcsAudioTarget = false;
}

//-------------------------------------------------------------------------------------------------
function stopGameAudio ()
{
    stopEngineAudio();
    for ( const source of activeEffects )
    {
        try
        {
            source.stop();
        }
        catch ( _ )
        {}
    }
    activeEffects.clear();
    footVoices.clear();
}

//-------------------------------------------------------------------------------------------------
function isGravelEffect ( type )
{
    return type === "foot" || type === "hull" || type === "wreckage" || type === "wreckageFoot" || type === "rock";
}

//-------------------------------------------------------------------------------------------------
function playEffect ( type, intensity = 1, when )
{
    if ( !audioReady() )
    {
        return false;
    }
    const buffer = effectBuffers [ type ];
    if ( !buffer )
    {
        return false;
    }
    const start = Math.max ( audioContext.currentTime, Number.isFinite ( when ) ? when : audioContext.currentTime );
    const end   = start + buffer.duration;
    if ( type === "foot" && !footVoiceAvailable ( start, end ) )
    {
        return false;
    }
    let source;
    let gain;

    // Use the same strength-to-volume curve and sample for feet and debris.
    // Only intact landing feet have the four-voice limit; every independent
    // wreckage strike is mixed concurrently, without stealing other voices.
    // The shared, deliberately quiet gravel buffer gives ample mix headroom.
    const gravel  = isGravelEffect ( type );
    const cleanup = () =>
    {
        activeEffects.delete ( source );
        footVoices.delete ( source );
        try
        {
            source?.disconnect();
            gain?.disconnect();
        }
        catch ( _ )
        {}
    };
    try
    {
        source          = audioContext.createBufferSource();
        gain            = audioContext.createGain();
        source.buffer   = buffer;
        gain.gain.value = gravel
            ? .84 * Math.pow ( clamp ( intensity, 0, 1 ), .85 )
            : type === "contact" ? .032 + .045 * intensity : 1;
        source.connect ( gain ).connect ( master );
        activeEffects.add ( source );
        if ( type === "foot" )
        {
            footVoices.set ( source, { start, end } );
        }
        source.onended = cleanup;
        source.start ( start );
        return true;
    }
    catch ( _ )
    {
        cleanup();
        return false;
    }
}
// Estimate the distance between the render clock and the audio actually
// reaching the speaker. Web Audio timestamps share performance.now's origin.

//-------------------------------------------------------------------------------------------------
function audioClockMapping ()
{
    const current = audioContext?.currentTime ?? 0;
    const now     = performance.now();
    let delay     = null;
    if ( audioContext && typeof audioContext.getOutputTimestamp === "function" )
    {
        try
        {
            const timestamp = audioContext.getOutputTimestamp();
            if ( timestamp && Number.isFinite ( timestamp.contextTime ) &&
                 Number.isFinite ( timestamp.performanceTime ) &&
                 timestamp.performanceTime > 0 && timestamp.contextTime > 0 )
            {
                // Project the graph's current timestamp onto the performance clock.
                // Do not treat currentTime-contextTime alone as a latency estimate.
                const estimate = ( timestamp.performanceTime + ( current - timestamp.contextTime ) * 1000 - now ) / 1000;
                if ( estimate >= -.01 && estimate <= 1.5 )
                {
                    delay = Math.max ( 0, estimate );
                }
            }
        }
        catch ( _ )
        {}
    }
    if ( delay === null )
    {
        delay = ( Number.isFinite ( audioContext?.baseLatency ) ? Math.max ( 0, audioContext.baseLatency ) : 0 ) +
            ( Number.isFinite ( audioContext?.outputLatency ) ? Math.max ( 0, audioContext.outputLatency ) : .015 );
    }
    return {
        now,
        current,
        delay: clamp ( delay, 0, 1.5 )
    };
}

//-------------------------------------------------------------------------------------------------
function engineState ( snapshot )
{
    return {
        main: snapshot.mode !== "crashed" && !!snapshot.ship.main,
        rcs: snapshot.mode !== "crashed" && !!( snapshot.ship.left || snapshot.ship.right )
    };
}

//-------------------------------------------------------------------------------------------------
function resetRecordedAudioCursor ( playback, cursor, elapsed, skipSeen = false )
{
    const time       = Math.min ( playback.end, playback.start + elapsed );
    cursor.nextAudio = 0;
    while ( cursor.nextAudio < playback.events.length )
    {
        const eventTime = playback.events [ cursor.nextAudio ].t;
        const skip      = skipSeen ? eventTime <= time + 1e-7 : eventTime < time - 1e-7;
        if ( !skip )
        {
            break;
        }
        cursor.nextAudio++;
    }
    const snapshot         = sampleReplayAt ( playback, time );
    cursor.nextEngineFrame = snapshot.frameIndex + 1;
    cursor.engineInitial   = true;
}

//-------------------------------------------------------------------------------------------------
function scheduleRecordedAudio ( playback, cursor, elapsed, through, mapTime, snapshot = null )
{
    const time = Math.min ( playback.end, playback.start + elapsed );
    snapshot   = snapshot || sampleReplayAt ( playback, time );
    if ( !audioReady() )
    {
        // Do not queue stale sounds while audio is suspended or muted.
        while ( cursor.nextAudio < playback.events.length && playback.events [ cursor.nextAudio ].t <= time + 1e-7 )
        {
            cursor.nextAudio++;
        }
        cursor.nextEngineFrame = snapshot.frameIndex + 1;
        cursor.engineInitial   = true;
        return;
    }
    if ( cursor.engineInitial )
    {
        const flags = engineState ( snapshot );
        audioUpdate ( flags.main, flags.rcs, mapTime ( time ) );
        cursor.engineInitial = false;
    }
    while ( cursor.nextAudio < playback.events.length && playback.events [ cursor.nextAudio ].t <= through + 1e-7 )
    {
        const event = playback.events [ cursor.nextAudio++ ];
        playEffect ( event.type, event.intensity, mapTime ( event.t ) );
    }
    while ( cursor.nextEngineFrame < playback.frames.length && playback.frames [ cursor.nextEngineFrame ].t <= through + 1e-7 )
    {
        const frame = playback.frames [ cursor.nextEngineFrame++ ];
        const flags = engineState ( frame );
        audioUpdate ( flags.main, flags.rcs, mapTime ( frame.t ) );
    }
}

//-------------------------------------------------------------------------------------------------
function beginReplayAudio ( playback, resuming = false )
{
    stopGameAudio();
    resetRecordedAudioCursor ( playback, playback, playback.elapsed, resuming );
    // A short, measured pre-roll gives even the first replay sound enough
    // hardware lead time. Live flight controls are never delayed this way.
    const clock              = audioClockMapping();
    playback.audioPreroll    = audioReady() ? clock.delay + .035 : 0;
    playback.audioOriginPerf = clock.now + playback.audioPreroll * 1000 - playback.elapsed * 1000;
    return clock.now;
}

//-------------------------------------------------------------------------------------------------
function scheduleReplayAudio ( playback, snapshot = null )
{
    const clock   = audioClockMapping();
    const lead    = playback.audioPreroll || 0;
    const through = Math.min ( playback.end, playback.start + playback.elapsed + Math.max ( 0, clock.delay + .12 - lead ) );
    // Estimate the next display presentation, then schedule its matching
    // audio in advance on the audio clock, rather than at the RAF callback.
    const mapTime = time =>
    {
        const due = playback.audioOriginPerf + ( time - playback.start ) * 1000 + 8;
        return clock.current + ( due - clock.now ) / 1000 - clock.delay;
    };
    scheduleRecordedAudio ( playback, playback, playback.elapsed, through, mapTime, snapshot );
}

export {
    audioClockMapping, audioContext, audioInit, audioReady, audioUpdate,
    beginReplayAudio, effectBuffers, isGravelEffect, master, playEffect,
    resetRecordedAudioCursor, scheduleRecordedAudio, scheduleReplayAudio,
    soundEnabled, stopEngineAudio, stopGameAudio, toggleSound
};
