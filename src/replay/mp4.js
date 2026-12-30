//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Write a single fast-start MP4 track from length-prefixed WebCodecs AVC samples.
//-------------------------------------------------------------------------------------------------

const TIMESCALE = 90000;

const ascii  = text => Uint8Array.from ( text, character => character.charCodeAt ( 0 ) );
const zeros  = count => new Uint8Array ( count );
const uint16 = value => Uint8Array.of ( value >>> 8, value );
const uint32 = value => Uint8Array.of ( value >>> 24, value >>> 16, value >>> 8, value );
const sizeOf = buffers => buffers.reduce ( ( size, buffer ) => size + buffer.byteLength, 0 );

//-------------------------------------------------------------------------------------------------
// Long flights can have more samples than a function accepts as separate arguments.

function uint32Table ( values )
{
    const bytes = new Uint8Array ( values.length * 4 );
    const table = new DataView ( bytes.buffer );
    values.forEach ( ( value, i ) => table.setUint32 ( i * 4, value ) );
    return bytes;
}

//-------------------------------------------------------------------------------------------------
function join ( ...buffers )
{
    const data = new Uint8Array ( sizeOf ( buffers ) );
    let offset = 0;
    for ( const buffer of buffers )
    {
        data.set ( buffer, offset );
        offset += buffer.byteLength;
    }
    return data;
}

//-------------------------------------------------------------------------------------------------
function box ( type, ...payload )
{
    return join ( uint32 ( 8 + sizeOf ( payload ) ), ascii ( type ), ...payload );
}

//-------------------------------------------------------------------------------------------------
function fullBox ( type, flags, ...payload )
{
    return box ( type, uint32 ( flags ), ...payload );
}

//-------------------------------------------------------------------------------------------------
// Firefox 157 on Windows supplied an avcC record with a second copy of each NAL header.
// The first keyframe still carries the correct sequence and picture parameter sets (SPS/PPS).
// Repair only an exact match against both sets. Leave all other encoder records intact.

function decoderConfiguration ( description, keyframe )
{
    if ( description [ 0 ] !== 1 || description [ 4 ] !== 3 || description [ 5 ] !== 1 )
    {
        return description;
    }
    const view = new DataView ( keyframe.buffer, keyframe.byteOffset, keyframe.byteLength );
    let sequence;
    let picture;
    for ( let offset = 0; offset + 4 < keyframe.length; )
    {
        const length = view.getUint32 ( offset );
        offset += 4;
        if ( !length || offset + length > keyframe.length )
        {
            return description;
        }
        const type = keyframe [ offset ] & 31;
        if ( type === 7 )
        {
            sequence = keyframe.subarray ( offset, offset + length );
        }
        if ( type === 8 )
        {
            picture = keyframe.subarray ( offset, offset + length );
        }
        offset += length;
    }
    if ( !sequence || !picture || sequence.length + picture.length + 13 !== description.length )
    {
        return description;
    }
    const duplicated = join ( description.subarray ( 0, 6 ),
        uint16 ( sequence.length + 1 ), sequence.subarray ( 0, 1 ), sequence, Uint8Array.of ( 1 ),
        uint16 ( picture.length + 1 ), picture.subarray ( 0, 1 ), picture );
    if ( !description.every ( ( byte, index ) => byte === duplicated [ index ] ) )
    {
        return description;
    }
    return join ( description.subarray ( 0, 4 ), Uint8Array.of ( 0xff, 0xe1 ),
        uint16 ( sequence.length ), sequence, Uint8Array.of ( 1 ), uint16 ( picture.length ), picture );
}

//-------------------------------------------------------------------------------------------------
// Count frames on the same clock as the MP4 sample table. Accumulated simulation
// roundoff must not add an empty frame at the end of a long recording.

export function mp4FrameCount ( seconds, fps )
{
    return Math.ceil ( Math.round ( seconds * TIMESCALE ) / ( TIMESCALE / fps ) );
}

//-------------------------------------------------------------------------------------------------
export function muxReplayMp4 ( samples, avcC, width, height, fps = 30, seconds = samples.length / fps )
{
    if ( !samples.length || !avcC?.length || samples [ 0 ].type !== "key" )
    {
        throw new Error ( "Incomplete H.264 video." );
    }

    const delta      = TIMESCALE / fps;
    const duration   = Math.round ( seconds * TIMESCALE );
    const lastDelta  = duration - ( samples.length - 1 ) * delta;
    const sizes      = uint32Table ( samples.map ( sample => sample.data.byteLength ) );
    const keys       = samples.flatMap ( ( sample, i ) => sample.type === "key" ? [ i + 1 ] : [] );
    const keyframes  = uint32Table ( keys );
    const payload    = samples.map ( sample => sample.data );
    const mediaBytes = sizeOf ( payload );
    if ( mediaBytes + 8 >= 0xffffffff || duration >= 0xffffffff )
    {
        throw new Error ( "Video is too large to export." );
    }
    if ( lastDelta < 1 || lastDelta > delta )
    {
        throw new Error ( "Video frame count does not match the replay duration." );
    }

    // A 120 Hz simulation tick can end the replay partway through a 30 Hz frame.

    const timing = lastDelta === delta || samples.length === 1
        ? fullBox ( "stts", 0, uint32 ( 1 ), uint32 ( samples.length ), uint32 ( lastDelta ) )
        : fullBox ( "stts", 0, uint32 ( 2 ), uint32 ( samples.length - 1 ), uint32 ( delta ), uint32 ( 1 ), uint32 ( lastDelta ) );

    const matrix = join ( uint32 ( 0x10000 ), zeros ( 12 ), uint32 ( 0x10000 ), zeros ( 12 ), uint32 ( 0x40000000 ) );
    const configuration = decoderConfiguration ( avcC, samples [ 0 ].data );
    const format = box ( "avc1", zeros ( 6 ), uint16 ( 1 ), zeros ( 16 ), uint16 ( width ), uint16 ( height ),
        uint32 ( 0x00480000 ), uint32 ( 0x00480000 ), zeros ( 4 ), uint16 ( 1 ), zeros ( 32 ),
        uint16 ( 24 ), uint16 ( 0xffff ), box ( "avcC", configuration ) );
    const fileType = box ( "ftyp", ascii ( "isom" ), uint32 ( 0x200 ), ascii ( "isomiso2avc1mp41" ) );

    function movie ( offset )
    {
        const sampleTable = box ( "stbl",
            fullBox ( "stsd", 0, uint32 ( 1 ), format ),
            timing,
            fullBox ( "stsc", 0, uint32 ( 1 ), uint32 ( 1 ), uint32 ( samples.length ), uint32 ( 1 ) ),
            fullBox ( "stsz", 0, uint32 ( 0 ), uint32 ( samples.length ), sizes ),
            fullBox ( "stco", 0, uint32 ( 1 ), uint32 ( offset ) ),
            fullBox ( "stss", 0, uint32 ( keys.length ), keyframes ) );

        const information = box ( "minf", fullBox ( "vmhd", 1, zeros ( 8 ) ),
            box ( "dinf", fullBox ( "dref", 0, uint32 ( 1 ), fullBox ( "url ", 1 ) ) ), sampleTable );
        const media = box ( "mdia",
            fullBox ( "mdhd", 0, zeros ( 8 ), uint32 ( TIMESCALE ), uint32 ( duration ), uint16 ( 0x55c4 ), uint16 ( 0 ) ),
            fullBox ( "hdlr", 0, uint32 ( 0 ), ascii ( "vide" ), zeros ( 12 ), ascii ( "VideoHandler\0" ) ), information );
        const track = box ( "trak", fullBox ( "tkhd", 7, zeros ( 8 ), uint32 ( 1 ), uint32 ( 0 ), uint32 ( duration ),
            zeros ( 16 ), matrix, uint32 ( width * 65536 ), uint32 ( height * 65536 ) ), media );

        return box ( "moov", fullBox ( "mvhd", 0, zeros ( 8 ), uint32 ( TIMESCALE ), uint32 ( duration ),
            uint32 ( 0x10000 ), uint16 ( 0x100 ), zeros ( 10 ), matrix, zeros ( 24 ), uint32 ( 2 ) ), track );
    }

    // The chunk starts immediately after the fixed-size movie metadata and the eight-byte mdat header.

    const metadata = movie ( fileType.length + movie ( 0 ).length + 8 );
    return new Blob ( [ fileType, metadata, uint32 ( mediaBytes + 8 ), ascii ( "mdat" ), ...payload ], { type: "video/mp4" } );
}
