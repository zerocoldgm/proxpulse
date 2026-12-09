/** Legge la prima riga dello standard input (per passare password senza mostrarle). */
export async function readStdinLine() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.split(/\r?\n/)[0];
}
