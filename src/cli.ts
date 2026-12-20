import { packageVersion } from './config.js';
import { anonymizeFile } from './anonymize.js';

export interface CliIo {
  out(s: string): void;
  err(s: string): void;
  env: NodeJS.ProcessEnv;
}

const HELP = `Usage: agentdash [command]

Commands:
  start                 Start the local dashboard (the default)
  index                 Index harness logs once and exit
  anonymize <in> <out>  Write a same-shape anonymized copy of a log file
  --version             Print the version
  help                  Show this help
`;

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [cmd = 'start'] = argv;
  switch (cmd) {
    case '--version':
    case '-v':
    case 'version':
      io.out(packageVersion() + '\n');
      return 0;
    case 'help':
    case '--help':
    case '-h':
      io.out(HELP);
      return 0;
    case 'anonymize': {
      const [, inPath, outPath] = argv;
      if (!inPath || !outPath) {
        io.err('Usage: agentdash anonymize <in> <out>\n');
        return 2;
      }
      const { lines } = await anonymizeFile(inPath, outPath);
      io.out(`anonymized ${lines} lines to ${outPath}\n`);
      return 0;
    }
    case 'start':
    case 'index':
      io.err(`agentdash ${cmd}: not implemented yet\n`);
      return 1;
    default:
      io.err(`agentdash: unknown command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}
