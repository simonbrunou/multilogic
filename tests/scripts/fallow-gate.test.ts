import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it.each(['git commit -m test', 'git push'])(
  'uses the project Fallow for %s even with an older CLI on PATH',
  (command) => {
    const root = mkdtempSync(join(tmpdir(), 'fallow gate-'));
    try {
      const hooks = join(root, '.claude/hooks');
      const bin = join(root, 'node_modules/.bin');
      mkdirSync(hooks, { recursive: true });
      mkdirSync(bin, { recursive: true });
      const gate = join(hooks, 'fallow-gate.sh');
      copyFileSync('.claude/hooks/fallow-gate.sh', gate);
      const cli = (version: string, verdict: string) =>
        `#!/bin/sh
if [ "$1" = --version ]; then echo "fallow ${version}"; echo "verified: yes"; exit; fi
echo '{"verdict":"${verdict}"}'
`;
      writeFileSync(join(root, 'fallow'), cli('3.59.1', 'pass'), { mode: 0o755 });
      writeFileSync(join(bin, 'fallow'), cli('4.0.1', 'fail'), { mode: 0o755 });
      const run = (cmd: string) =>
        spawnSync('bash', [gate], {
          cwd: hooks,
          env: { ...process.env, PATH: `${root}:${process.env.PATH}`, FALLOW_GATE_MIN_VERSION: '' },
          input: JSON.stringify({ tool_input: { command: cmd } }),
          encoding: 'utf8'
        });
      expect(run('git status').status).toBe(0);
      const result = run(command);
      expect(result.status, result.stderr).toBe(2);
      expect(result.stderr).toContain('blocked by fallow 4.0.1 at node_modules/.bin/fallow');
      writeFileSync(join(bin, 'fallow'), cli('4.0.1', 'pass'));
      expect(run(command).status).toBe(0);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
);
