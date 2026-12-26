import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');

function walkTsFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkTsFiles(full, acc);
      continue;
    }
    if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) {
      acc.push(full);
    }
  }
  return acc;
}

function filesContaining(needles: string[]): string[] {
  const srcRoot = join(ROOT, 'src');
  return walkTsFiles(srcRoot).filter((file) => {
    const text = readFileSync(file, 'utf8');
    return needles.some((n) => text.includes(n));
  });
}

function complexityAllowList(eslintConfig: string): string[] {
  const block = eslintConfig.split('sonarjs/cognitive-complexity')[0];
  const filesMatch = block.match(/files:\s*\[([\s\S]*?)\]/g);
  if (!filesMatch || filesMatch.length === 0) {
    return [];
  }
  const last = filesMatch[filesMatch.length - 1];
  return [...last.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

describe('CI y complejidad backend-hardening (S6, S22, S23)', () => {
  it('test_s6_ci_workflow_runs_tsc_no_emit_including_specs', () => {
    const ci = readFileSync(
      join(ROOT, '.github', 'workflows', 'ci.yml'),
      'utf8',
    );
    const eslintTsconfig = readFileSync(
      join(ROOT, 'tsconfig.eslint.json'),
      'utf8',
    );
    const buildTsconfig = readFileSync(
      join(ROOT, 'tsconfig.build.json'),
      'utf8',
    );

    expect(ci).toMatch(/tsc --noEmit/);
    expect(eslintTsconfig).toMatch(/src\/\*\*\/*/);
    expect(buildTsconfig).toMatch(/\*\*\/\*spec\.ts/);
    expect(ci).not.toMatch(/nest build[\s\S]*tsc --noEmit\s*$/);
  });

  it('test_s22_extracted_expense_receipt_amount_functions_complexity_at_most_10', () => {
    const eslintConfig = readFileSync(join(ROOT, 'eslint.config.mjs'), 'utf8');
    const allow = complexityAllowList(eslintConfig);
    const touched = filesContaining([
      'async createExpense(',
      'async createExpenseWithReceipt(',
      'async createIncome(',
      'buildMoneyEntryCoreUpdateFields',
      'resolveAmountUsd',
      'buildBcvAmountPatch',
      'buildCanonicalUsdPatchForDay',
    ]).map((f) => f.slice(ROOT.length + 1).replace(/\\/g, '/'));

    expect(touched.length).toBeGreaterThan(0);
    for (const file of touched) {
      const covered =
        allow.includes(file) ||
        allow.some((pattern) => {
          if (pattern.endsWith('/**/*.ts')) {
            return file.startsWith(pattern.replace('/**/*.ts', '/'));
          }
          return false;
        });
      expect({ file, covered, allow }).toEqual(
        expect.objectContaining({ covered: true }),
      );
    }
  });

  it('test_s23_lint_ci_cognitive_complexity_at_most_12_without_new_exclusions', () => {
    const eslintConfig = readFileSync(join(ROOT, 'eslint.config.mjs'), 'utf8');
    expect(eslintConfig).toMatch(/complexity:\s*\['error',\s*10\]/);
    expect(eslintConfig).toMatch(
      /sonarjs\/cognitive-complexity':\s*\['error',\s*12\]/,
    );
    expect(eslintConfig).not.toMatch(
      /ignores:\s*\[[^\]]*src\/me\/me\.service\.ts/,
    );

    const allow = complexityAllowList(eslintConfig);
    const touched = filesContaining([
      'async createExpense(',
      'async createExpenseWithReceipt(',
      'async createIncome(',
      'buildMoneyEntryCoreUpdateFields',
      'buildCanonicalUsdPatchForDay',
    ]).map((f) => f.slice(ROOT.length + 1).replace(/\\/g, '/'));

    for (const file of touched) {
      expect(allow).toContain(file);
    }
    expect(touched).not.toContain('src/me/me.service.ts');
  });
});
