import styles from './seeder-cells.module.css';

// One cell per seeder at the last observation; the index's best-seeded torrent has 12.
const CELLS = 12;

export function SeederCells({ count, size = 'small' }: { count: number | null; size?: 'small' | 'large' }) {
  const lit = Math.min(count ?? 0, CELLS);
  return (
    <span className={styles.cells} data-size={size} aria-hidden='true'>
      {Array.from({ length: CELLS }, (_, i) => (
        <span key={i} data-lit={i < lit} />
      ))}
    </span>
  );
}
