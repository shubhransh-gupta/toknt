import { resolve } from 'node:path';
import {
  buildCodebaseGraph,
  saveCodebaseGraph,
  queryCodebaseGraph,
  getGraphOverview,
} from '@toknt/optimizer';
import { getCache } from '../utils.js';

export async function indexCommand(
  targetPath?: string,
  options: { query?: string } = {}
): Promise<void> {
  const rootDir = resolve(targetPath ?? process.cwd());
  const cache = getCache();
  const graph = await buildCodebaseGraph(rootDir);
  const savedAt = await saveCodebaseGraph(cache.getBaseDir(), graph);

  if (options.query) {
    console.log(queryCodebaseGraph(graph, options.query));
  } else {
    console.log(getGraphOverview(graph));
  }
  console.log(`\nSaved graph to ${savedAt}`);
}
