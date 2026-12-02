/**
 * Lightweight zero-dependency glob matcher supporting `*`, `**`, `?`, and normalized POSIX paths.
 */
function normalize(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function globToRegExp(pattern: string): RegExp {
  const norm = normalize(pattern);
  let regexStr = '^';
  let i = 0;

  while (i < norm.length) {
    const ch = norm[i]!;
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i++;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      i++;
      continue;
    }
    if ('^$+?.()|[]{}'.includes(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
    i++;
  }

  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

const regexCache = new Map<string, RegExp>();

export function matchGlob(filePath: string, pattern: string): boolean {
  const normFile = normalize(filePath);
  const normPat = normalize(pattern);

  // Allow plain substring shorthand if pattern has no glob metacharacters and no leading anchor
  const hasGlobMeta = /[*?[\]]/.test(normPat);
  if (!hasGlobMeta) {
    if (normPat.endsWith('/')) {
      return normFile.toLowerCase().startsWith(normPat.toLowerCase()) ||
        normFile.toLowerCase().includes(`/${normPat.toLowerCase()}`);
    }
    return (
      normFile.toLowerCase() === normPat.toLowerCase() ||
      normFile.toLowerCase().endsWith(`/${normPat.toLowerCase()}`) ||
      normFile.toLowerCase().includes(`/${normPat.toLowerCase()}/`)
    );
  }

  let re = regexCache.get(normPat);
  if (!re) {
    re = globToRegExp(normPat);
    regexCache.set(normPat, re);
  }
  return re.test(normFile);
}

export function matchesAnyGlob(filePath: string, patterns: string[]): boolean {
  return patterns.some((pat) => matchGlob(filePath, pat));
}

export function filterOutIgnoredPaths(filePaths: string[], ignorePaths?: string[]): string[] {
  if (!ignorePaths || ignorePaths.length === 0) return filePaths;
  return filePaths.filter((p) => !matchesAnyGlob(p, ignorePaths));
}
