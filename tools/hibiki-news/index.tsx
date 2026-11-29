import React from 'react';
import {ThreeCanvas} from '@remotion/three';
import {AbsoluteFill, Audio, Composition, Sequence, interpolate, registerRoot, staticFile, useCurrentFrame} from 'remotion';
import {CatmullRomCurve3, TubeGeometry, Vector3} from 'three';

const width = 1080;
const height = 1920;
const fps = 30;
const skin = '#f5bda9';
const hair = '#151323';

type Point = [number, number, number];

function Oval({at, size, color}: {at: Point; size: Point; color: string}) {
  return <mesh position={at} scale={size}>
    <sphereGeometry args={[1, 32, 24]} />
    <meshStandardMaterial color={color} roughness={0.76} />
  </mesh>;
}

function Panel({at, size, color, glow = false}: {at: Point; size: Point; color: string; glow?: boolean}) {
  return <mesh position={at}>
    <boxGeometry args={size}/>
    <meshStandardMaterial color={color} roughness={0.6} emissive={glow ? color : '#000000'} emissiveIntensity={glow ? 0.65 : 0}/>
  </mesh>;
}

function AnchorSet({frame, speech}: {frame: number; speech: number}) {
  return <>
    <group position={[0, 0, -0.54]}>
      <Oval at={[0, 0.27, 0]} size={[0.97, 0.88, 0.23]} color="#625473"/>
      <Oval at={[0, 0.25, 0.14]} size={[0.88, 0.78, 0.16]} color="#362b48"/>
      <Oval at={[0, -0.56, 0.29]} size={[0.83, 0.18, 0.48]} color="#272136"/>
      <Panel at={[-0.9, -0.43, 0.35]} size={[0.19, 0.14, 0.57]} color="#584766"/>
      <Panel at={[0.9, -0.43, 0.35]} size={[0.19, 0.14, 0.57]} color="#584766"/>
    </group>
    <Hibiki frame={frame} speech={speech}/>
    <Oval at={[-0.52, -0.56, 0.64]} size={[0.16, 0.085, 0.15]} color={skin}/>
    <Oval at={[0.48, -0.56, 0.65]} size={[0.16, 0.086, 0.14]} color={skin}/>
    <Panel at={[0, -0.67, 0.67]} size={[3.24, 0.16, 0.76]} color="#303044"/>
    <Panel at={[0, -0.9, 0.86]} size={[3.15, 0.36, 0.29]} color="#252139"/>
    <Panel at={[0, -0.75, 1.013]} size={[3.13, 0.026, 0.015]} color="#ac7df6" glow/>
    <Panel at={[0, -0.989, 1.013]} size={[2.9, 0.016, 0.015]} color="#604993"/>
    <group position={[-1.02, -0.57, 0.64]}>
      <Oval at={[0, 0, 0]} size={[0.14, 0.027, 0.115]} color="#161525"/>
      <Strand points={[[0, 0.012, 0], [0.06, 0.19, -0.01], [0.22, 0.32, -0.04]]} color="#a699b6" radius={0.024}/>
      <Oval at={[0.245, 0.34, -0.04]} size={[0.106, 0.065, 0.074]} color="#222034"/>
      <Oval at={[0.311, 0.36, 0.015]} size={[0.018, 0.018, 0.01]} color="#f97896"/>
    </group>
    <group position={[0.79, -0.577, 0.76]} rotation={[0, 0.13, 0]}>
      <Panel at={[0, 0, 0]} size={[0.43, 0.035, 0.28]} color="#373146"/>
      <Panel at={[0, 0.022, 0]} size={[0.39, 0.013, 0.243]} color="#efe8ff"/>
      <Panel at={[0.046, 0.03, 0.022]} size={[0.23, 0.004, 0.017]} color="#a089b9"/>
      <Panel at={[0.046, 0.03, -0.028]} size={[0.23, 0.004, 0.017]} color="#a089b9"/>
    </group>
  </>;
}

function Strand({points, color, radius, taper = false}: {points: Point[]; color: string; radius: number; taper?: boolean}) {
  const geometry = React.useMemo(() => {
    const curve = new CatmullRomCurve3(points.map(point => new Vector3(...point)));
    const tube = new TubeGeometry(curve, 18, radius, 8, false);
    if (taper) {
      const position = tube.attributes.position;
      const vertex = new Vector3();
      for (let index = 0; index < position.count; index++) {
        const along = Math.floor(index / 9) / 18;
        const center = curve.getPointAt(along);
        vertex.fromBufferAttribute(position, index).lerp(center, along ** 3 * 0.98);
        position.setXYZ(index, vertex.x, vertex.y, vertex.z);
      }
      tube.computeVertexNormals();
    }
    return tube;
  }, [points, radius, taper]);
  React.useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry}>
    <meshStandardMaterial color={color} roughness={0.58}/>
  </mesh>;
}

function Hibiki({frame, speech}: {frame: number; speech: number}) {
  const t = frame / fps;
  const blink = [2.1, 5.1, 8.8, 12.2].some(time => Math.abs(time - t) < 0.065);
  return <group position={[0, Math.sin(t * 2.7) * 0.018, 0]}>
    <Oval at={[0, -0.46, 0]} size={[0.88, 0.76, 0.44]} color="#181824"/>
    <Oval at={[0, -0.39, 0.26]} size={[0.43, 0.62, 0.27]} color="#282636"/>
    <Oval at={[-0.67, -0.55, 0.08]} size={[0.29, 0.52, 0.3]} color="#202033"/>
    <Oval at={[0.67, -0.55, 0.08]} size={[0.29, 0.52, 0.3]} color="#202033"/>
    <Strand points={[[-0.43, -0.12, 0.39], [-0.41, -0.52, 0.45], [-0.31, -0.96, 0.43]]} color="#343142" radius={0.024}/>
    <Strand points={[[0.43, -0.12, 0.39], [0.41, -0.52, 0.45], [0.31, -0.96, 0.43]]} color="#343142" radius={0.024}/>
    <Oval at={[0, 0.16, 0.02]} size={[0.25, 0.3, 0.23]} color={skin}/>
    <Strand points={[[-0.33, -0.11, 0.39], [-0.25, -0.34, 0.51], [0, -0.54, 0.55], [0.25, -0.34, 0.51], [0.33, -0.11, 0.39]]} color="#c1bdcf" radius={0.017}/>
    <group position={[0, -0.55, 0.57]}>
      <mesh><octahedronGeometry args={[0.12, 0]}/><meshStandardMaterial color="#e5d7ff" metalness={0.55} roughness={0.3}/></mesh>
    </group>
    <group position={[0, 0.93, 0]} rotation={[Math.sin(t * 2.1) * 0.037, Math.sin(t * 1.1) * 0.11, Math.sin(t * 1.35) * 0.046]}>
      <Oval at={[0, 0.03, -0.11]} size={[0.87, 0.85, 0.67]} color={hair}/>
      <Oval at={[0, -0.08, 0.12]} size={[0.73, 0.7, 0.58]} color={skin}/>
      {[-1, 1].map(side => <group key={side}>
        <Oval at={[side * 0.7, -0.19, 0.13]} size={[0.13, 0.2, 0.14]} color={skin}/>
        <Oval at={[side * 0.74, -0.32, 0.23]} size={[0.044, 0.048, 0.021]} color="#f5e7ff"/>
        <Oval at={[side * 0.27, -0.115, 0.647]} size={[0.172, blink ? 0.019 : 0.185, 0.05]} color="#342039"/>
        {!blink && <>
          <Oval at={[side * 0.265, -0.126, 0.681]} size={[0.138, 0.151, 0.042]} color="#fff1df"/>
          <Oval at={[side * 0.247, -0.123, 0.714]} size={[0.093, 0.128, 0.044]} color="#684168"/>
          <Oval at={[side * 0.243, -0.126, 0.744]} size={[0.052, 0.083, 0.026]} color="#1d1429"/>
          <Oval at={[side * 0.247 - 0.026, -0.073, 0.767]} size={[0.034, 0.037, 0.015]} color="#fffafb"/>
        </>}
        <Oval at={[side * 0.43, -0.328, 0.557]} size={[0.107, 0.053, 0.021]} color="#ee8e9f"/>
      </group>)}
      <Oval at={[0, -0.29, 0.691]} size={[0.052, 0.05, 0.035]} color="#eda98e"/>
      <Oval at={[0, -0.466, 0.607]} size={[0.096, 0.018 + speech * 0.078, 0.045]} color="#692a49"/>
      {speech > 0.22 && <Oval at={[0, -0.485, 0.643]} size={[0.046, speech * 0.027, 0.017]} color="#fa91ad"/>}
      <Oval at={[0, 0.395, 0.1]} size={[0.78, 0.51, 0.59]} color={hair}/>
      {[-3, -2, -1, 0, 1, 2, 3].map(index => <Strand key={index}
        points={[[index * 0.13 + 0.17, 0.70 - Math.abs(index) * 0.028, 0.33], [index * 0.18 + 0.043, 0.448, 0.665], [index * 0.197 - 0.085, 0.14 + (index + 1) ** 2 * 0.007, 0.706 - Math.abs(index) * 0.038]]}
        color={index % 2 ? '#242038' : '#1c192d'} radius={0.094 - Math.abs(index) * 0.007} taper/>)}
      <Strand points={[[0.04, 0.7, -0.17], [-0.18, 0.91, -0.02], [-0.35, 0.86, 0.17]]} color="#252038" radius={0.064}/>
    </group>
  </group>;
}

type EpisodeStory = {
  group: string;
  title: string;
  credit: string;
  audio: string;
  envelope: number[];
  captions: {at: number; text: string; key?: string}[];
};

type EpisodeProps = {edition: string; stories: EpisodeStory[]};

function Story({edition, story}: {edition: string; story: EpisodeStory}) {
  const frame = useCurrentFrame();
  const time = frame / fps;
  const cue = story.captions.findLast(cut => time >= cut.at);
  const keyword = cue?.key;
  const keyAt = keyword ? (cue?.text.indexOf(keyword) ?? -1) : -1;
  const close = frame >= story.envelope.length / 2;
  const lift = interpolate(frame, [0, 13], [55, 0], {extrapolateRight: 'clamp'});
  return <AbsoluteFill style={{background: 'radial-gradient(ellipse at 68% 29%,#433064 0%,#241a3d 35%,#141222 73%)', color: '#fff8ff', fontFamily: 'Segoe UI, sans-serif'}}>
    <div style={{position: 'absolute', inset: '5% 5% 18%', border: '1px solid #ac86dd48', borderRadius: 44, background: 'repeating-linear-gradient(90deg,transparent 0 135px,#9a74d211 136px 141px,transparent 142px 274px)'}}/>
    <div style={{position: 'absolute', left: 80, top: 110, letterSpacing: 8, fontWeight: 800, fontSize: 30}}>✦ HIBIKI NEWS</div>
    <div style={{position: 'absolute', left: 81, top: 167, color: '#c4a8e4', fontSize: 24, letterSpacing: 2}}>{edition}</div>
    <div style={{position: 'absolute', left: 77, right: 92, top: 250, padding: '33px 38px', border: '2px solid #8062ad', borderLeft: '6px solid #b37fe9', borderRadius: 18, boxShadow: '0 12px 42px #110d24', background: 'linear-gradient(115deg,#17132c,#362550)', transform: `translateY(${lift}px)`}}>
      <div style={{fontSize: 27, letterSpacing: 5, color: '#d0a9fb', fontWeight: 800}}>{story.group}</div>
      <div style={{fontSize: story.title.length > 65 ? 42 : 60, fontWeight: 850, lineHeight: 1, marginTop: 14, whiteSpace: 'pre-line'}}>{story.title}</div>
      <div style={{fontSize: 20, marginTop: 18, color: '#d7c6ed'}}>{story.credit}</div>
    </div>
    <div style={{position: 'absolute', top: 510, left: -30, transform: close ? 'scale(1.02)' : 'scale(0.92)'}}>
      <ThreeCanvas width={width} height={1110} camera={{position: [0, 0.5, 6.2], fov: 37}} gl={{alpha: true, antialias: true}}>
        <ambientLight intensity={1.45} />
        <directionalLight position={[-3, 6, 4]} intensity={2.3} color="#fff0df"/>
        <directionalLight position={[4, 1, -4]} intensity={3} color="#ae76ff"/>
        <AnchorSet frame={frame} speech={story.envelope[frame] ?? 0}/>
      </ThreeCanvas>
    </div>
    <div style={{position: 'absolute', top: 1480, left: 75, right: 100, padding: '22px 28px', minHeight: 106, borderRadius: 23, background: '#12101cec', border: '1px solid #735997', fontSize: 42, fontWeight: 750, textAlign: 'center', lineHeight: 1.19}}>
      {cue && keyword && keyAt >= 0 ? <>{cue.text.slice(0, keyAt)}<span style={{color: '#e6b4ff'}}>{keyword}</span>{cue.text.slice(keyAt + keyword.length)}</> : cue?.text}
    </div>
    <Audio src={staticFile(story.audio)}/>
  </AbsoluteFill>;
}

function Episode({edition, stories}: EpisodeProps) {
  let offset = 0;
  return <AbsoluteFill>{stories.map((story, index) => {
    const from = offset;
    offset += story.envelope.length;
    return <Sequence key={index} from={from} durationInFrames={story.envelope.length}>
      <Story edition={edition} story={story}/>
    </Sequence>;
  })}</AbsoluteFill>;
}

const defaults: EpisodeProps = {edition: '', stories: []};

registerRoot(() => <Composition id="HibikiEpisode" component={Episode} width={width} height={height} fps={fps}
  durationInFrames={1} defaultProps={defaults}
  calculateMetadata={({props}) => {
    const durationInFrames = props.stories.reduce((sum, story) => sum + story.envelope.length, 0);
    if (!durationInFrames) throw new Error('Generate out/episode.json before rendering Hibiki News');
    return {durationInFrames};
  }}/>);
