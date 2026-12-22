import { useId } from 'react';
import { GAP_STROKE, PIECES, PIECE_PARTS, TRANSFORM } from '../logo/pieces';
import styles from './key-avatar.module.css';

const TONES = [0.86, 0.7, 0.56, 0.77];

// 32-bit FNV-1a, enough to spread keys over a few hundred looks.
function hash(value: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

type KeyAvatarProps = {
  /** A key, or a name in a preview. Leave it out where nobody has signed: the mark is then an empty outline. */
  value?: string;
  size?: number;
  className?: string;
};

// The logo's four pieces, turned and coloured from a key, so the same key always gets the same mark.
// It is decoration, not a fingerprint to compare by eye.
export function KeyAvatar({ value, size = 48, className }: KeyAvatarProps) {
  const maskId = `avatar-gap-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const svg = { className: `${styles.avatar} ${className ?? ''}`, width: size, height: size, viewBox: '-20 0 430 430', 'aria-hidden': true, focusable: false } as const;
  if (!value)
    return (
      <svg {...svg}>
        <path d={PIECES} transform={TRANSFORM} className={styles.unsigned} />
      </svg>
    );
  const h = hash(value);
  // Two hues, each from teal through blue, violet and red to amber. The arc left out holds lime, which means a passed check.
  const hues = [170 + (h % 245), 170 + ((h >>> 13) % 245)];
  const first = (h >>> 11) % TONES.length;
  return (
    <svg {...svg}>
      <defs>
        <mask id={maskId} maskUnits='userSpaceOnUse' x={-20} y={0} width={430} height={430}>
          <rect x={-20} width={430} height={430} fill='white' />
          <path d={PIECES} transform={TRANSFORM} fill='none' stroke='black' strokeWidth={GAP_STROKE} strokeLinejoin='round' />
        </mask>
      </defs>
      <g transform={`rotate(${((h >>> 8) % 6) * 60} 195 215)`}>
        <g mask={`url(#${maskId})`}>
          {PIECE_PARTS.map(({ d }, i) => (
            <path key={d} d={d} transform={TRANSFORM} fill={`oklch(${TONES[(i + first) % TONES.length]} 0.125 ${hues[i % 2] % 360})`} />
          ))}
        </g>
      </g>
    </svg>
  );
}
