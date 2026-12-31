declare module 'virtual:lupi-home' {
  const html: string;
  export default html;
}

// Vite resolves a stylesheet import once its link has loaded.
declare module '*.css' {}
