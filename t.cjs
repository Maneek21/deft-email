const fs = require('fs'); const guide = fs.readFileSync('README.md', 'utf8').replace(/\r/g, '');
const lines = /exec -e NOW="\$NOW" -e OLD="\$OLD" email sh -c '([^\n]*)'\n/.exec(guide)[1];
fs.writeFileSync('lines.sh', lines.replace('seq 150', 'seq 3').replace('sleep 2', 'eval "$BETWEEN"; sleep 1'));
