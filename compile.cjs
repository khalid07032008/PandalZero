const fs = require('node:fs');
const path = require('node:path');

const project = path.resolve(__dirname, '..');
const soljson = require(path.resolve(process.argv[2]));
const openZeppelin = path.resolve(process.argv[3]);
const file = 'contracts/PandaLZero.sol';
const dependencyPrefix = '@openzeppelin/contracts/';
const sources = {};

function load(name) {
  if (Object.hasOwn(sources, name)) return;
  const location = name.startsWith(dependencyPrefix)
    ? path.join(openZeppelin, name.slice(dependencyPrefix.length))
    : path.join(project, name);
  const content = fs.readFileSync(location, 'utf8');
  sources[name] = { content };
  for (const [, specifier] of content.matchAll(/\bimport\s+(?:[^;]*?\sfrom\s+)?["']([^"']+)["']\s*;/g)) {
    const resolved = specifier.startsWith('.') ? path.posix.join(path.posix.dirname(name), specifier) : specifier;
    load(resolved);
  }
}

load(file);
const input = {
  language: 'Solidity', sources,
  settings: {
    optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', viaIR: true,
    outputSelection: { [file]: { PandaLZero: ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.methodIdentifiers'] } },
  },
};
const compile = soljson.cwrap('solidity_compile', 'string', ['string', 'number', 'number']);
const result = JSON.parse(compile(JSON.stringify(input), 0, 0));
for (const issue of result.errors ?? []) console.error(issue.formattedMessage);
if (result.errors?.some(({ severity }) => severity === 'error')) process.exit(1);
const contract = result.contracts[file].PandaLZero;
const selectors = Object.fromEntries(Object.entries(contract.evm.methodIdentifiers).map(([signature, selector]) => [signature, `0x${selector}`]));
const artifact = {
  abi: contract.abi,
  bytecode: `0x${contract.evm.bytecode.object}`,
  runtimeBytecode: `0x${contract.evm.deployedBytecode.object}`,
};
if ((artifact.runtimeBytecode.length - 2) / 2 > 24_576) throw new Error('Runtime bytecode exceeds the EVM size limit.');
fs.writeFileSync(path.join(project, 'dist', 'abi-selectors.js'), `export const methods = ${JSON.stringify(selectors, null, 2)};\n`);
fs.writeFileSync(path.join(project, 'dist', 'pandalzero-contract.json'), `${JSON.stringify(artifact)}\n`);
console.log(`Compiled ${file}, ${(artifact.runtimeBytecode.length - 2) / 2} runtime bytes.`);
