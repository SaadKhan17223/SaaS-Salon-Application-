const paths = {
  overview: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z',
  calendar: 'M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.500a1 1 0 0 1 1-1zM4 11h16M8.500 4v4M15.500 4v4',
  queue: 'M4 7h2M4 12h2M4 17h2M10 7h10M10 12h10M10 17h6',
  customers: 'M12 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM5 20c.4-3.600 3.300-5.500 7-5.500s6.600 1.900 7 5.500',
  services: 'M6.500 8.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM6.500 20.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM8.500 7.500 20 17M8.500 16.500 20 7',
  staff: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c.3-3.200 2.800-5 6-5s5.700 1.800 6 5M15.500 5.300a3 3 0 0 1 0 5.400M17.500 14.300c2 .6 3.300 2.200 3.500 4.700',
  commission: 'M6.500 9.500a2.250 2.250 0 1 0 0-4.500 2.250 2.250 0 0 0 0 4.500zM17.500 19a2.250 2.250 0 1 0 0-4.500 2.250 2.250 0 0 0 0 4.500zM18 5.500 6 18.500',
  settings: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  more: 'M5.500 12h.01M12 12h.01M18.500 12h.01',
};
export type IconName = keyof typeof paths;

/** Decorative: every icon sits beside or inside a labelled control. */
export function Icon({ name, className = 'size-5.5' }: { name: IconName; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
