/**
 * Light-theme palette shared by the main document and the separately injected
 * Document Picture-in-Picture window. `src/styles.css` mirrors these values as
 * `--color-*` custom properties and the theme contract test keeps them in sync.
 */
export const LIGHT_THEME = {
  background: '#f2ebdd',
  backgroundRaised: '#f8f2e7',
  surface: '#fffaf1',
  surfaceRaised: '#fffdf8',
  surfaceSoft: '#f6eedf',
  surfaceInset: '#efe6d6',
  overlay: '#fffaf2',
  line: '#d9ceba',
  lineStrong: '#96876f',
  text: '#241f18',
  textStrong: '#17130e',
  muted: '#5e5547',
  subtle: '#6f6555',
  accent: '#8a4b12',
  accentStrong: '#6f3a0a',
  accentSoft: '#f3e4cf',
  onAccent: '#fffaf0',
  focus: '#0b5f8a',
  success: '#17694f',
  successSoft: '#e6f2ec',
  warning: '#7a5008',
  warningSoft: '#f8edda',
  danger: '#a32f2a',
  dangerSoft: '#fae7e3',
  info: '#1d5d8b',
  infoSoft: '#e7f0f6',
  video: '#07060a',
  videoScrim: 'rgba(8, 7, 10, 0.36)',
  backdrop: 'rgba(42, 32, 21, 0.42)',
} as const;
