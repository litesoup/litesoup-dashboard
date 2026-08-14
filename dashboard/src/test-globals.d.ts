// Ambient declarations for Bun's test globals (describe/it/expect/...).
//
// bun-types deliberately excludes these from its main index (see
// bun-types/test-globals.d.ts); they are loaded via this triple-slash
// reference. Keeping them in a dedicated file means the runtime test globals
// are typed for `bun test` without polluting the app source.
/// <reference types="bun-types/test-globals" />