/*
 * Seenzo compatibility patch for react-native-draggable-flatlist@4.0.3
 * with React Native 0.88 / Reanimated 4.
 *
 * - Migrates the one InteractionManager.runAfterInteractions usage to
 *   requestIdleCallback (the RN 0.87+ supported alternative).
 * - Keeps Reanimated dependency arrays on web but passes undefined on native,
 *   where Reanimated 4 ignores them and otherwise warns repeatedly.
 *
 * Operates only on this installed third-party package. No app/data changes.
 * Re-runnable after npm install; --check is read-only.
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const packageRoot = path.resolve(__dirname, '../node_modules/react-native-draggable-flatlist');
const manifestPath = path.join(packageRoot, 'package.json');
const checkOnly = process.argv.includes('--check');

if (!fs.existsSync(manifestPath)) {
  console.error('[seenzo:rn088] react-native-draggable-flatlist is not installed.');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.version !== '4.0.3') {
  console.error(`[seenzo:rn088] Expected 4.0.3, found ${manifest.version}. Re-evaluate patch for the new version.`);
  process.exit(1);
}

const targetDirectories = ['src', 'lib/commonjs', 'lib/module'];
const reanimatedDependencyPositions = new Map([
  ['useAnimatedReaction', 2],
  ['useDerivedValue', 1],
  ['useAnimatedStyle', 1],
  ['useAnimatedScrollHandler', 1],
  ['useAnimatedProps', 1],
]);
const sourceFileRelative = 'src/components/DraggableFlatList.tsx';
const scriptFiles = [];
for (const folder of targetDirectories) {
  const root = path.join(packageRoot, folder);
  if (!fs.existsSync(root)) continue;
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (/\.(?:tsx?|jsx?)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) scriptFiles.push(full);
    }
  }
}

let migratedInteraction = 0;
let strippedNativeDeps = 0;
let modifiedFiles = 0;
let remainingProblems = 0;
let sourceFound = false;
for (const file of scriptFiles.sort()) {
  const relative = path.relative(packageRoot, file).split(path.sep).join('/');
  const original = fs.readFileSync(file, 'utf8');
  const parsed = ts.createSourceFile(
    file, original, ts.ScriptTarget.Latest, true,
    /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : /\.ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS
  );
  const edits = [];
  const getCalleeName = (expression) => {
    if (ts.isParenthesizedExpression(expression)) return getCalleeName(expression.expression);
    // Babel CommonJS emits (0, _reanimated.useDerivedValue)(...) calls.
    if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      return getCalleeName(expression.right);
    }
    if (ts.isIdentifier(expression)) return expression.text;
    if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
    return null;
  };
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = getCalleeName(callee);
      if (name === 'runAfterInteractions' &&
          ts.isPropertyAccessExpression(callee) &&
          /(?:^|\.)InteractionManager$/.test(callee.expression.getText(parsed))) {
        migratedInteraction++;
        edits.push({ start: callee.getStart(parsed), end: callee.getEnd(), replacement: 'requestIdleCallback' });
      }
      const dependencyIndex = reanimatedDependencyPositions.get(name);
      if (dependencyIndex !== undefined && node.arguments.length > dependencyIndex) {
        const dependencies = node.arguments[dependencyIndex];
        if (ts.isArrayLiteralExpression(dependencies)) {
          strippedNativeDeps++;
          const originalArray = dependencies.getText(parsed);
          edits.push({
            start: dependencies.getStart(parsed),
            end: dependencies.getEnd(),
            replacement: `(require('react-native').Platform.OS === 'web' ? ${originalArray} : undefined)`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  if (relative === sourceFileRelative) {
    sourceFound = true;
    if (!/\brequestIdleCallback\s*\(|\bInteractionManager\.runAfterInteractions\s*\(/.test(original)) {
      throw new Error(`[seenzo:rn088] Unexpected ${relative}: expected known scheduling call.`);
    }
  }
  if (!edits.length && relative !== sourceFileRelative) continue;
  edits.sort((a, b) => b.start - a.start);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].end > edits[i - 1].start) throw new Error(`[seenzo:rn088] Overlapping edits: ${relative}`);
  }
  let updated = original;
  for (const { start, end, replacement } of edits) {
    updated = updated.slice(0, start) + replacement + updated.slice(end);
  }
  if (relative === sourceFileRelative) {
    // This named import is removed in RN >=0.87; do not even import it.
    updated = updated.replace(/^[ \t]*InteractionManager,[ \t]*\r?\n/m, '');
  }
  if (updated !== original) {
    modifiedFiles++;
    if (!checkOnly) fs.writeFileSync(file, updated);
    else remainingProblems++;
  }
}
if (!sourceFound) throw new Error(`[seenzo:rn088] Missing ${sourceFileRelative}; package layout changed.`);
const status = checkOnly ? (remainingProblems ? 'NEEDS PATCH' : 'PASS') : 'PATCHED';
console.log(`[seenzo:rn088] ${status}: ${modifiedFiles} files; ${migratedInteraction} removed-API calls; ${strippedNativeDeps} native dependency warnings.`);
if (checkOnly && remainingProblems) process.exit(1);
