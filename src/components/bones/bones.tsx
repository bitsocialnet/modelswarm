import { Suspense, type ReactNode } from 'react';
import type { ResponsiveBones } from 'boneyard-js';
import { configureBoneyard, Skeleton } from 'boneyard-js/react';
import styles from './bones.module.css';

// The CSP allows no inline <style> elements, so boneyard's own pulse and shimmer keyframes would be
// blocked. Bones are solid and the animation comes from bones.module.css instead.
// Captures are keyed by viewport width, so pick them by viewport width too.
configureBoneyard({ animate: 'solid', color: 'var(--rule)', boneClass: styles.bone, select: 'viewport' });

// `boneyard-js build` sets this flag in its headless browser so every <Skeleton> renders its real
// content for capture. Outside a capture, loaded content renders without the skeleton's wrapper.
// Recapture after a layout change, with `PORTLESS=0 yarn start` running (the index.html path keeps the
// CLI on these pages instead of crawling), then delete the src/bones/registry.ts it also writes:
// home-feed is saved posts only, since a capture never connects.
//   B=http://localhost:5191/index.html; yarn exec boneyard-js build "$B#/" "$B#/models" "$B#/release" \
//     "$B#/profile" "$B#/how" "$B#/model?m=unsloth%2Fgemma-4-E2B-it-GGUF&hash=14d16719c7104b7871fc3e526cd9abdcbf0ca763" --force
const capturing = typeof window !== 'undefined' && (window as { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD === true;
// Capture-only rules in bones.module.css. boneyard draws only childless or inline-only elements, so a
// button or chip with an icon would come out as its icon alone; hiding those icons records each control
// as one bone. Closed <details> content is hidden too.
if (capturing) document.documentElement.dataset.boneCapture = '';

type BonesProps = {
  /** The name `boneyard-js build` captures the loaded content under, as src/bones/<name>.bones.json. */
  name: string;
  /** That file, imported where it is used so each page's chunk carries only its own bones. */
  bones: object;
  loading: boolean;
  /** Announced to screen readers while loading. */
  label: string;
  className?: string;
  children?: ReactNode;
};

export function Bones({ name, bones, loading, label, className, children }: BonesProps) {
  if (!loading && !capturing) return children;
  return (
    <>
      {loading && (
        <p className='visually-hidden' role='status'>
          {label}
        </p>
      )}
      <Skeleton name={name} initialBones={bones as ResponsiveBones} loading={loading} className={className}>
        {/* While loading, the bones reserve their captured height. Placeholder children would shrink them
            to their own height, since boneyard scales bones to the container. */}
        {loading ? null : children}
      </Skeleton>
    </>
  );
}

// Suspense that shows the bones captured from what it resolves to.
export function SuspenseBones({ name, bones, label, className, children }: Omit<BonesProps, 'loading'>) {
  return (
    <Suspense fallback={<Bones name={name} bones={bones} label={label} className={className} loading />}>
      <Bones name={name} bones={bones} label={label} className={className} loading={false}>
        {children}
      </Bones>
    </Suspense>
  );
}
