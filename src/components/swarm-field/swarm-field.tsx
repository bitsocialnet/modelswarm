import { useId, useState } from 'react';
import { PIECE_PARTS, TRANSFORM } from '../logo/pieces';
import styles from './swarm-field.module.css';

const WIDTH = 1200;
const HEIGHT = 220;
const LAYERS = 5;

type PieceState = 'base' | 'partial' | 'verified';

type MoundPart = {
  d: string;
  state: PieceState;
};

type MoundItem = {
  id: number;
  layer: number;
  transform: string;
  knockoutPath: string;
  parts: MoundPart[];
};

// A seeded random source so the mound is identical on every visit and in every build.
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Organic mound profile: low at the viewport edges, rising gently toward the centre.
function moundCeiling(x: number) {
  const u = x / WIDTH;
  const arch = Math.sin(u * Math.PI);
  const hill = 0.72 * arch ** 0.75 + 0.22 * Math.sin(u * Math.PI * 3.2 - 0.5) * arch;
  return 192 - Math.max(0.18, hill) * 145;
}

// A gravity-settled heap of interlocking ModelSwarm hexagons and loose pieces resting flush
// on the footer's top border. Dark knockout strokes separate overlapping marks cleanly.
const ITEMS: MoundItem[] = (() => {
  const random = seeded(4207);
  const raw: {
    x: number;
    y: number;
    size: number;
    angle: number;
    layer: number;
    isLoosePiece: boolean;
    pieceIdx: number;
    verifiedCount: number;
  }[] = [];

  for (let layer = 0; layer < LAYERS; layer += 1) {
    const count = 19 + layer * 4;
    for (let i = 0; i < count; i += 1) {
      const x = (i + 0.15 + random() * 0.7) * (WIDTH / count);
      const ceilY = moundCeiling(x);
      const depthT = layer / (LAYERS - 1);
      const yMin = ceilY + depthT * 42;
      const yMax = Math.min(228, ceilY + 55 + depthT * 135);
      const y = yMin + random() * Math.max(8, yMax - yMin);
      if (y < ceilY - 8) continue;

      const size = 44 + random() * 26 + depthT * 10;
      const angle = (random() - 0.5) * 95;
      const isLoosePiece = random() < 0.18;
      const pieceIdx = Math.floor(random() * PIECE_PARTS.length);
      const roll = random();
      const verifiedCount = roll < 0.08 ? PIECE_PARTS.length : roll < 0.24 ? 1 + Math.floor(random() * 2) : 0;

      raw.push({ x, y, size, angle, layer, isLoosePiece, pieceIdx, verifiedCount });
    }
  }

  raw.sort((a, b) => a.layer - b.layer || a.y - b.y);

  return raw.map((item, idx) => {
    const scale = item.size / 430;
    const sourceParts = item.isLoosePiece ? [PIECE_PARTS[item.pieceIdx]] : PIECE_PARTS;
    const parts: MoundPart[] = sourceParts.map((part, pIdx) => {
      const isLit = item.verifiedCount === PIECE_PARTS.length || (item.verifiedCount > 0 && (pIdx + idx) % PIECE_PARTS.length < item.verifiedCount);
      const isFullLime = item.verifiedCount === PIECE_PARTS.length && item.layer >= 3;
      const state: PieceState = isFullLime ? 'verified' : isLit ? 'partial' : 'base';
      return { d: part.d, state };
    });

    return {
      id: idx,
      layer: item.layer,
      transform: `translate(${item.x.toFixed(1)} ${item.y.toFixed(1)}) rotate(${item.angle.toFixed(1)}) scale(${scale.toFixed(4)}) translate(-195 -215)`,
      knockoutPath: sourceParts.map((part) => part.d).join(' '),
      parts,
    };
  });
})();

export function SwarmField() {
  const clipId = `swarm-mound-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [locked, setLocked] = useState<ReadonlySet<number>>(() => new Set());

  const toggle = (id: number) => {
    setLocked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className={styles.field} aria-hidden='true'>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio='xMidYMax slice' focusable='false'>
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={0} width={WIDTH} height={HEIGHT} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          {ITEMS.map((item) => (
            <g key={item.id} className={styles.item} data-locked={locked.has(item.id) || undefined} transform={item.transform} onClick={() => toggle(item.id)}>
              <g className={styles.inner}>
                <path className={styles.knockout} d={item.knockoutPath} transform={TRANSFORM} />
                {item.parts.map((part, pIdx) => (
                  <path key={pIdx} className={styles.piece} data-layer={item.layer} data-state={part.state} d={part.d} transform={TRANSFORM} />
                ))}
              </g>
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
