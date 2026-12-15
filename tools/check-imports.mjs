// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import ts from 'typescript';

// Parse source so type-only dependencies, dynamic imports and re-exports
// all follow the same package rules.
export function auditImports(source, fileName) {
  const imports = [];
  const errors = [];
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);

  function record(node) {
    if (node && ts.isStringLiteralLike(node)) imports.push(node.text);
    else errors.push('Nonliteral dependency in ' + fileName);
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) {
      record(node.moduleSpecifier);
    } else if (ts.isExternalModuleReference(node)) {
      record(node.expression);
    } else if (ts.isImportTypeNode(node)) {
      record(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    } else if (ts.isCallExpression(node)) {
      const fn = node.expression;
      if (fn.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(fn) && fn.text === 'require')) {
        record(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { imports, errors };
}

export function auditGraph(edges) {
  const errors = [];
  const visited = new Set();
  const inStack = new Set();
  const path = [];
  function dfs(node) {
    if (visited.has(node)) return;
    if (inStack.has(node)) {
      const cycle = path.slice(path.indexOf(node)).concat(node);
      errors.push('Dependency cycle detected: ' + cycle.join(' -> '));
      return;
    }
    inStack.add(node);
    path.push(node);
    for (const neighbor of [...edges.get(node)].sort()) {
      if (edges.has(neighbor)) dfs(neighbor);
    }
    path.pop();
    inStack.delete(node);
    visited.add(node);
  }
  for (const node of [...edges.keys()].sort()) dfs(node);
  return errors;
}
