import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join, resolve} from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const [, , manifestPath, outputPath] = process.argv;
if (!manifestPath || !outputPath?.endsWith('.json')) {
  throw new Error('Usage: bun run prepare-episode MANIFEST.json out/episode.json');
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const output = resolve(outputPath);
const key = process.env.ELEVENLABS_API_KEY?.trim();
if (!key) throw new Error('ELEVENLABS_API_KEY is required');

const groupNames = ['aespa', 'Hearts2Hearts', 'IVE'];
const stories = groupNames.map(group => {
  const story = manifest.stories.filter(item => item.group === group)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
  if (!story) throw new Error(`Missing published story for ${group}`);
  return story;
});

const assetDirectory = join(root, 'public', 'episode');
mkdirSync(assetDirectory, {recursive: true});
const fps = 30;
const samplesPerFrame = 800;
const cues = [];
let totalFrames = 0;

function decode(bytes) {
  return execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '24000', '-f', 's16le', 'pipe:1'], {input: bytes});
}

function wave(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const edition = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric',
}).format(Math.max(...stories.map(story => Date.parse(story.publishedAt)))).toUpperCase();
const props = {edition, stories: []};
for (const story of stories) {
  console.log(`${story.group} · ${story.publishedAt} · ${story.title}`);
  const captions = [];
  const audioParts = [];
  let frames = 0;
  const sentences = story.narration.match(/[^.!?]+[.!?]*/g)?.map(line => line.trim()).filter(Boolean) ?? [];
  if (!sentences.length) throw new Error(`Missing narration for ${story.id}`);
  if (!props.stories.length) sentences.unshift('Ini Hibiki News. Yuk, simak kabar K-pop pekan ini.');
  for (const sentence of sentences) {
    const spoken = sentence.replace(/\bIVE\b/g, 'Aiv').replace(/\baespa\b/gi, 'Espa')
      .replaceAll('Hearts2Hearts', 'Harts to Harts');
    const response = await fetch('https://api.elevenlabs.io/v1/text-to-speech/SOYHLrjzK2X1ezoPC6cr?output_format=mp3_44100_128', {
      signal: AbortSignal.timeout(45000),
      method: 'POST',
      headers: {'xi-api-key': key, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        text: spoken, model_id: 'eleven_multilingual_v2', language_code: 'id',
        voice_settings: {stability: 0.45, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true},
      }),
    });
    if (!response.ok) throw new Error(`ElevenLabs returned HTTP ${response.status}`);
    const pcm = decode(Buffer.from(await response.arrayBuffer()));
    if (!pcm.length) throw new Error('ElevenLabs produced empty audio');
    const lineFrames = Math.ceil(pcm.length / (samplesPerFrame * 2)) + 4;
    const words = sentence.split(/\s+/);
    const captionPages = Math.ceil(words.join(' ').length / 82);
    const wordsPerPage = Math.ceil(words.length / captionPages);
    for (let index = 0; index < words.length; index += wordsPerPage) {
      const start = frames + Math.floor(lineFrames * index / words.length);
      const end = frames + Math.floor(lineFrames * Math.min(words.length, index + wordsPerPage) / words.length);
      const text = words.slice(index, index + wordsPerPage).join(' ');
      captions.push({at: start / fps, text, key: text.includes(story.group) ? story.group : undefined});
      cues.push({start: totalFrames + start, end: totalFrames + end, text});
    }
    audioParts.push(pcm, Buffer.alloc(lineFrames * samplesPerFrame * 2 - pcm.length));
    frames += lineFrames;
  }
  const pcm = Buffer.concat(audioParts);
  const envelope = Array.from({length: frames}, (_, frame) => {
    let energy = 0;
    for (let sample = 0; sample < samplesPerFrame; sample++) {
      energy += (pcm.readInt16LE((frame * samplesPerFrame + sample) * 2) / 32768) ** 2;
    }
    return +Math.min(1, Math.max(0, Math.sqrt(energy / samplesPerFrame) - 0.012) * 9).toFixed(3);
  });
  const audio = `${createHash('sha256').update(story.id).digest('hex').slice(0, 16)}.wav`;
  writeFileSync(join(assetDirectory, audio), wave(pcm));
  props.stories.push({
    id: story.id, group: story.group, title: story.title,
    credit: [...new Set(story.sources.map(source => source.publisherName || source.publisherDomain).filter(Boolean))].slice(0, 2).join(' · '),
    captions, envelope, audio: `episode/${audio}`,
  });
  totalFrames += frames;
}
const stamp = frame => new Date(Math.round(frame * 1000 / fps)).toISOString().slice(11, 23).replace('.', ',');
mkdirSync(dirname(output), {recursive: true});
writeFileSync(output, JSON.stringify(props));
writeFileSync(output.replace(/\.json$/, '.srt'), cues.map(({start, end, text}, index) =>
  `${index + 1}\n${stamp(start)} --> ${stamp(end)}\n${text}\n`).join('\n'));
writeFileSync(output.replace(/\.json$/, '-sources.md'), stories.map(story =>
  `## ${story.group} — ${story.title}\n${story.sources.map(source => `- ${source.sourceUrl}`).join('\n')}`).join('\n\n') + '\n');
