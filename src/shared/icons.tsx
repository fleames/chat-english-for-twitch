import type { SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'width' | 'height'> & { size?: number };

function strokeProps({ size = 18, ...rest }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    ...rest,
  };
}

export function GearIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <circle cx="12" cy="12" r="6.4" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 2.6v3M12 18.4v3M2.6 12h3M18.4 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
    </svg>
  );
}

export function SparkleIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...rest}>
      <path d="M11 3.5l1.9 5.2a2 2 0 0 0 1.2 1.2l5.2 1.9-5.2 1.9a2 2 0 0 0-1.2 1.2L11 20.1l-1.9-5.2a2 2 0 0 0-1.2-1.2l-5.2-1.9 5.2-1.9a2 2 0 0 0 1.2-1.2z" />
      <path d="M19 2.4l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z" opacity=".8" />
    </svg>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M4 12h15" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M12 4l9 15.5H3z" />
      <path d="M12 10v4.5" />
      <circle cx="12" cy="17.2" r=".6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function BoltIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M13 2.8L5.5 13.5H11l-1 7.7L17.5 10H12z" />
    </svg>
  );
}

export function CloudIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M7 18.5h9.5a4 4 0 0 0 .7-7.95A6 6 0 0 0 5.8 9.7 4.5 4.5 0 0 0 7 18.5z" />
    </svg>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.9 12.1L20 3M15.5 7.5l3 3M18 5l2.5 2.5" />
    </svg>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M20 11a8 8 0 0 0-14.3-4.4L4 8.5" />
      <path d="M4 4v4.5h4.5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.4L20 15.5" />
      <path d="M20 20v-4.5h-4.5" />
    </svg>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <svg {...strokeProps(props)}>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4z" />
      <path d="M10 21h4" />
      <path d="M12 3.2V5" />
    </svg>
  );
}
