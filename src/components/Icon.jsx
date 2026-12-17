import { HugeiconsIcon } from '@hugeicons/react';

/** Thin wrapper so every icon shares stroke and sizing. */
export default function Icon({ icon, size = 22, strokeWidth = 1.8, className = '', ...rest }) {
  return <HugeiconsIcon icon={icon} size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" {...rest} />;
}
