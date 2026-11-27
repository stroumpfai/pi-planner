// Vite resolves an imported image to its served URL.
declare module '*.png' {
  const src: string
  export default src
}
