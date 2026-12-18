import { writeFile } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';
// Load the current platform definitions even if dist/ was built before a route change.
const { openapi } = await tsImport('../backend/openapi.ts', import.meta.url);
await writeFile(new URL('../openapi.json', import.meta.url), JSON.stringify(openapi, null, 2) + '\n');
