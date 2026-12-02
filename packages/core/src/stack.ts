import fs from 'node:fs';
import path from 'node:path';
import type { ProjectStack } from './types.js';

function exists(repoRoot: string, relPath: string): boolean {
  return fs.existsSync(path.join(repoRoot, relPath));
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function detectProjectStack(repoRoot: string): ProjectStack {
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const suggestedVerifyCommands: string[] = [];
  let packageManager: string | null = null;
  let isMonorepo = false;

  // Node / TypeScript / JavaScript
  const pkgPath = path.join(repoRoot, 'package.json');
  const pkg = readJsonSafe(pkgPath);
  if (pkg) {
    const hasTsConfig = exists(repoRoot, 'tsconfig.json') || exists(repoRoot, 'tsconfig.base.json');
    const deps = {
      ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}),
    };

    if (hasTsConfig || 'typescript' in deps) {
      languages.add('typescript');
    } else {
      languages.add('javascript');
    }

    if (exists(repoRoot, 'pnpm-lock.yaml') || exists(repoRoot, 'pnpm-workspace.yaml')) {
      packageManager = 'pnpm';
    } else if (exists(repoRoot, 'bun.lockb') || exists(repoRoot, 'bun.lock')) {
      packageManager = 'bun';
    } else if (exists(repoRoot, 'yarn.lock')) {
      packageManager = 'yarn';
    } else {
      packageManager = 'npm';
    }

    if (pkg.workspaces || exists(repoRoot, 'pnpm-workspace.yaml') || exists(repoRoot, 'turbo.json')) {
      isMonorepo = true;
    }

    if ('next' in deps) frameworks.add('nextjs');
    if ('react' in deps) frameworks.add('react');
    if ('vue' in deps) frameworks.add('vue');
    if ('@nestjs/core' in deps) frameworks.add('nestjs');
    if ('express' in deps) frameworks.add('express');
    if ('fastify' in deps) frameworks.add('fastify');
    if ('hono' in deps) frameworks.add('hono');

    const scripts = (pkg.scripts as Record<string, string> | undefined) ?? {};
    const runPrefix = packageManager === 'npm' ? 'npm run' : packageManager;

    if (scripts.typecheck) {
      suggestedVerifyCommands.push(`${runPrefix} typecheck`);
    } else if (scripts.build && hasTsConfig) {
      suggestedVerifyCommands.push(`${runPrefix} build`);
    }
    if (scripts.lint) {
      suggestedVerifyCommands.push(`${runPrefix} lint`);
    }
    if (scripts.test && !scripts.test.includes('no test specified')) {
      suggestedVerifyCommands.push(packageManager === 'npm' ? 'npm test' : `${packageManager} test`);
    }
  }

  // Python
  if (
    exists(repoRoot, 'pyproject.toml') ||
    exists(repoRoot, 'requirements.txt') ||
    exists(repoRoot, 'setup.py')
  ) {
    languages.add('python');
    if (!packageManager) {
      if (exists(repoRoot, 'uv.lock')) packageManager = 'uv';
      else if (exists(repoRoot, 'poetry.lock')) packageManager = 'poetry';
      else packageManager = 'pip';
    }
    const pyprojectText = exists(repoRoot, 'pyproject.toml')
      ? fs.readFileSync(path.join(repoRoot, 'pyproject.toml'), 'utf8')
      : '';
    if (/fastapi/i.test(pyprojectText)) frameworks.add('fastapi');
    if (/django/i.test(pyprojectText)) frameworks.add('django');
    if (/flask/i.test(pyprojectText)) frameworks.add('flask');

    if (packageManager === 'uv') {
      suggestedVerifyCommands.push('uv run pytest');
    } else if (packageManager === 'poetry') {
      suggestedVerifyCommands.push('poetry run pytest');
    } else {
      suggestedVerifyCommands.push('pytest');
    }
    if (/ruff/i.test(pyprojectText) || exists(repoRoot, 'ruff.toml')) {
      suggestedVerifyCommands.push('ruff check .');
    }
  }

  // Go
  if (exists(repoRoot, 'go.mod')) {
    languages.add('go');
    if (!packageManager) packageManager = 'go';
    const goMod = fs.readFileSync(path.join(repoRoot, 'go.mod'), 'utf8');
    if (/gin-gonic\/gin/i.test(goMod)) frameworks.add('gin');
    if (/labstack\/echo/i.test(goMod)) frameworks.add('echo');
    suggestedVerifyCommands.push('go test ./...');
    suggestedVerifyCommands.push('go vet ./...');
  }

  // Rust
  if (exists(repoRoot, 'Cargo.toml')) {
    languages.add('rust');
    if (!packageManager) packageManager = 'cargo';
    const cargoToml = fs.readFileSync(path.join(repoRoot, 'Cargo.toml'), 'utf8');
    if (/\[workspace\]/.test(cargoToml)) isMonorepo = true;
    if (/axum/i.test(cargoToml)) frameworks.add('axum');
    if (/actix-web/i.test(cargoToml)) frameworks.add('actix');
    suggestedVerifyCommands.push('cargo test');
    suggestedVerifyCommands.push('cargo clippy');
  }

  // Java / Kotlin
  if (exists(repoRoot, 'pom.xml')) {
    languages.add('java');
    if (!packageManager) packageManager = 'maven';
    suggestedVerifyCommands.push('mvn test');
  } else if (exists(repoRoot, 'build.gradle') || exists(repoRoot, 'build.gradle.kts')) {
    languages.add('java');
    if (!packageManager) packageManager = 'gradle';
    suggestedVerifyCommands.push('./gradlew test');
  }

  return {
    languages: Array.from(languages),
    frameworks: Array.from(frameworks),
    packageManager,
    isMonorepo,
    suggestedVerifyCommands: Array.from(new Set(suggestedVerifyCommands)),
  };
}
