import { resolve } from 'node:path';

const labFiles = new Map([
  ['index.html', 'text/html'],
  ['preview.css', 'text/css'],
  ['preview.mjs', 'text/javascript'],
  ['config.mjs', 'text/javascript'],
  ['lane-access.mjs', 'text/javascript'],
  ['open-route.mjs', 'text/javascript'],
]);

export async function serveMapLab(page) {
  await page.route('**/__test-map-lab/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    const contentType = labFiles.get(name);
    if (!contentType) return route.fulfill({ status: 404 });
    const path = resolve('map-lab', name);
    return route.fulfill({ path, contentType });
  });
}
