// Records everything pushed so tests can assert on it.
export const pushed = [];
export class Queue { constructor() {} async push(job) { pushed.push(job); } }
