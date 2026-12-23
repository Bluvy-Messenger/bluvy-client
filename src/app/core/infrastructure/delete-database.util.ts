/** Rejects when the browser refuses, so that nobody believes the data is gone. Waits while another tab uses it. */
export function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror   = () => reject(request.error ?? new Error(`Could not delete ${name}`));
  });
}
