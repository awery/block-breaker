import { meshChunk, type MeshJob, type MeshResult } from './mesher';

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<MeshJob>) => {
  const job = event.data;
  const mesh = meshChunk(job.padded, job.originX, job.originY, job.originZ, job.settings);
  const result: MeshResult = { generation: job.generation, chunkIndex: job.chunkIndex, mesh };
  // Transfer the buffers instead of copying them back to the main thread.
  scope.postMessage(result, [
    mesh.positions.buffer,
    mesh.normals.buffer,
    mesh.colors.buffer,
    mesh.layers.buffer,
    mesh.indices.buffer,
  ]);
};
