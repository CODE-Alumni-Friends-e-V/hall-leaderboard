/**
 * Official CODE wordmark from public/brand/code-logo.svg. Only the export's
 * empty side margins are trimmed; the original path is unchanged. Inherit
 * the existing foreground color so the same mark works in both themes.
 */
export default function CodeLogo({ height = 20, className = "" }: { height?: number; className?: string }) {
  return (
    <svg
      viewBox="33.5 0 124 32"
      height={height}
      width={height * (124 / 32)}
      role="img"
      aria-label="CODE"
      className={className}
      fill="currentColor"
    >
      <path d="M49.72,24.3c-4.34,0-7.83-3.79-7.83-8.41s3.49-8.41,7.83-8.41c2.05,0,3.98.95,5.42,2.37l5.54-5.33c-3.01-2.73-6.87-4.5-11.21-4.5-8.67,0-15.78,7.11-15.78,16s7.11,16,15.78,16c4.34,0,8.31-1.78,11.08-4.62l-5.54-5.33c-1.33,1.42-3.25,2.25-5.3,2.25ZM72.49.71l-15.3,14.7-.48.47,15.78,15.29,5.42-5.21-10.72-9.96,10.72-10.07-5.42-5.21ZM114.78,1.07h-10.36v29.75h10.48c9.52,0,16.39-5.69,16.39-14.81s-6.87-14.93-16.51-14.93ZM114.78,24.18h-2.53V7.82h2.53c5.54,0,8.43,3.56,8.43,8.18s-3.13,8.18-8.43,8.18ZM157.31,7.82V1.07h-22.41v29.75h22.41v-6.64h-14.58v-5.1h14.22v-6.64h-14.22v-4.62h14.58ZM85.26.71l-5.42,5.21,10.72,10.07-10.72,9.96,5.42,5.21,15.78-15.29-.48-.47L85.26.71Z" />
    </svg>
  );
}
