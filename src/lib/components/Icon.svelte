<script lang="ts">
  const paths = {
    grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    stats: 'M5 20v-7m7 7V4m7 16V9',
    settings: 'M10 2h4l.7 2.6 2 .9 2.5-1.1 2.2 3.8-2 2v3.6l2 2-2.2 3.8-2.5-1.1-2 .9L14 22h-4l-.7-2.6-2-.9-2.5 1.1-2.2-3.8 2-2v-3.6l-2-2 2.2-3.8 2.5 1.1 2-.9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-5.5 5.2-5.5 14.8 0 20 5.5-5.2 5.5-14.8 0-20Z',
    calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18M8 15h.2M12 15h.2M16 15h.2',
    down: 'M6 9l6 6 6-6',
    arrow: 'M4 12h16m-7-7 7 7-7 7',
    shuffle: 'M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2q2 0 4-2.7M15 8.7Q17 6 19 6h2m-3-3 3 3-3 3',
  };
  let { name, size = 20 }: { name: keyof typeof paths; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width={name === 'stats' ? 3 : 2} stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
  <path d={paths[name]} />
</svg>
