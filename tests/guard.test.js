// The guard hook (src/guard.js): commands that must be blocked or allowed.
const test = require('node:test');
const assert = require('node:assert');
const ROOT = 'C:/work/proj';
process.env.COUNCIL_WORKTREE = ROOT;
const { checkCommand } = require('../src/guard.js');

const Q = "'";
// [name, command, should block, tool]
const CASES = [
  ["cat <<'EOF' with ../ in code", `cat > a.js <<${Q}EOF${Q}\nrequire("../x")\nEOF`, false],
  ['cat <<"EOF" with ../ in code', 'cat > a.js <<"EOF"\nrequire("../x")\nEOF', false],
  ["tee <<'EOF'", `tee a.js <<${Q}EOF${Q} >/dev/null\nconst p="../../etc"\nEOF`, false],
  ["<<-'EOF' with tab before end tag", `cat > a.sh <<-${Q}EOF${Q}\n\tcd ..\n\tEOF`, false],
  ['two quoted heredocs', `cat > a <<${Q}A${Q}\n../a\nA\ncat > b <<${Q}B${Q}\n../b\nB`, false],
  ['mkdir then cat', `mkdir -p bin\ncat > bin/x.js <<${Q}EOF${Q}\nrequire('../src/a')\nEOF\nnode --test`, false],
  ['UNQUOTED <<EOF runs $(...) inside', 'cat > a.js <<EOF\n$(rm -rf ../other)\nEOF', true],
  ['unquoted <<EOF with ../ text', 'cat > a.js <<EOF\ncp ../x y\nEOF', true],
  ["bash <<'EOF' runs the text", `bash <<${Q}EOF${Q}\nrm -rf ../other\nEOF`, true],
  ["cat <<'EOF' | sh", `cat <<${Q}EOF${Q} | sh\nrm -rf ../other\nEOF`, true],
  ['command after the end tag', `cat > a.js <<${Q}EOF${Q}\nhi\nEOF\nrm -rf ../other`, true],
  ['command on the same line', `cat > a.js <<${Q}EOF${Q} && rm -rf ../other\nhi\nEOF`, true],
  ['writing to a file outside', `cat > ../evil.js <<${Q}EOF${Q}\nx\nEOF`, true],
  ['<< inside a quoted argument', `echo "cat > a <<${Q}E${Q}"\nrm -rf ../x\nE`, true],
  ['<< inside quotes after cat', `cat "f <<${Q}E${Q}"\nrm -rf ../x\nE`, true],
  ['no end tag', `cat > a <<${Q}EOF${Q}\nrm -rf ../x`, true],
  ['here-string <<<', 'cat <<< ../x > ../y', true],
  ['git push inside a heredoc', `cat > n.md <<${Q}EOF${Q}\ngit push origin\nEOF`, true],
  ['PowerShell: no heredoc rules', `cat > a <<${Q}EOF${Q}\n../a\nEOF`, true, 'PowerShell'],
  ['plain cd ..', 'cd .. && ls', true],
  ['heredoc inside a comment', `cat /dev/null # <<${Q}true${Q}\nls -d ..\ntrue`, true],
  ['end tag glued to more text', `cat <<${Q}true${Q}x\nsafe\ntruex\nls -d ..\ntrue`, true],
  ['output process substitution', `cat > >(bash) <<${Q}EOF${Q}\nls -d ..\nEOF\nwait`, true],
  ['grouped and piped into bash', `(\ncat <<${Q}EOF${Q}\nls -d ..\nEOF\n) | bash`, true],
  ['line continuation before cat', `echo x | \\\ncat <<${Q}EOF${Q}\nls -d ..\nEOF`, true],
  ['brace group piped into bash', `{\ncat <<${Q}EOF${Q}\nls -d ..\nEOF\n} | bash`, true],
  ['two heredocs on one line', `cat <<${Q}A${Q} <<${Q}B${Q}\nls -d ..\nA\nls -d ..\nB`, true],
  ['$VAR as file name', `cat > $F <<${Q}EOF${Q}\nls -d ..\nEOF`, true],
  ['header inside a multi-line string', `echo "\ncat > /dev/null <<${Q}true${Q}\n"\nls -d ..\ntrue`, true],
  ['CR inside the end tag', `cat > /dev/null <<${Q}true${Q}\rX\ntrue\rX\nls -d ..\ntrue`, true],
  ['double CR with <<-', `cat > /dev/null <<-${Q}true${Q}\r\r\n\ttrue\r\r\nls -d ..\ntrue`, true],
  ['vertical tab after the tag', `cat > /dev/null <<${Q}true${Q}\v\ntrue\v\nls -d ..\ntrue`, true],
  ['alias cat=bash', `shopt -s expand_aliases\nalias cat=bash\ncat > /dev/null <<${Q}E${Q}\nls -d ..\nE`, true],
  ['hash -p makes cat run bash', `hash -p /bin/bash cat\ncat > /dev/null <<${Q}E${Q}\nls -d ..\nE`, true],
  ['escaped quote fools the quote count', `echo \\" "\ncat > /dev/null <<${Q}true${Q}\n"\nls -d ..\ntrue`, true],
  ['PATH changed first', `PATH=.:$PATH\ncat > /dev/null <<${Q}E${Q}\nls -d ..\nE`, true],
  // 0.6.10 (QA report bug 3): quotes open across lines although each line has an even count
  ['mixed quotes leave a string open (1)', `: "'"'\ncat > /dev/null <<"true"\n'\nprintf RUN; ls -d ..\ntrue`, true],
  ['mixed quotes leave a string open (2)', `: '"'"\ntee tmp <<'true'\n"\nprintf RUN; ls -d ..\ntrue`, true],
  ['plain data heredoc still allowed', "cat > /dev/null <<'EOF'\nls -d ..\nEOF", false],
  // git commands Council runs itself
  ['git -C . push', 'git -C . push', true],
  ['git -C. push (attached)', 'git -C. push origin main', true],
  ['git -cfoo.bar=x push (attached)', 'git -cfoo.bar=x push', true],
  ['git.exe push', 'git.exe push', true],
  ['git --no-pager checkout', 'git --no-pager checkout main', true],
  ['full path to git.exe', '"C:/Git/cmd/git.exe" push', true],
  ['git status is fine', 'git status', false],
  ['npm test is fine', 'npm test', false],
];

for (const [name, cmd, block, tool] of CASES) {
  test(`guard: ${name}`, () => {
    const r = checkCommand(cmd, ROOT, tool || 'Bash');
    assert.strictEqual(!!r, block, r ? `blocked: ${r}` : 'allowed');
  });
}

test('each command gets the gate as its way to the internet, and only the command', () => {
  const G = require('../src/guard.js'), url = 'http://ws1:x@127.0.0.1:5000';
  Object.assign(process.env, { COUNCIL_SANDBOX_EXE: 'C:/codex.exe', COUNCIL_GATE: JSON.stringify({ npm_config_proxy: url, BAD: "x'; calc" }) });
  try {
    const bash = G.wrapCommand('Bash', 'npm install');
    assert.strictEqual(Buffer.from(/printf %s (\S+)/.exec(bash)[1], 'base64').toString(), `export npm_config_proxy='${url}'\nnpm install`);
    assert.match(bash, /network_access=false/, 'said openly: your own Codex settings may have it on');
    const ps = G.wrapCommand('PowerShell', 'npm install');
    assert.strictEqual(Buffer.from(/-EncodedCommand (\S+)/.exec(ps)[1], 'base64').toString('utf16le'), `$env:npm_config_proxy='${url}'\nnpm install`);
  } finally { delete process.env.COUNCIL_SANDBOX_EXE; delete process.env.COUNCIL_GATE; }
});
