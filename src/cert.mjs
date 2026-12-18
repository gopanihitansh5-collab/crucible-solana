// Node side: everything in format.mjs plus hashing a file from disk.
import { createReadStream } from 'node:fs'
import { hashChunks } from './format.mjs'
export * from './format.mjs'
export const hashFile = (path) => hashChunks(createReadStream(path))
