import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Script distribuiti ai nodi: installazione e agent. */
export const SCRIPTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scripts');
export const AGENT_SCRIPT = path.join(SCRIPTS_DIR, 'proxpulse-agent.sh');
