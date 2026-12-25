// The shell allowlist. A command must match one of these from start to end,
// and may not contain anything that chains, redirects or substitutes.

const UNSAFE = /[;|&<>$`(){}@\r\n%^"']/;

const SAFE = [
  /^(hostname|whoami|ver|systeminfo|tasklist|ipconfig(\s+\/all)?|driverquery)$/i,
  /^(get-date|get-process|get-computerinfo|get-volume|get-netadapter|get-hotfix)$/i,
  /^get-service(\s+[\w*-]+)?$/i,
  /^(git)\s+(status|log --oneline -\d{1,3}|branch --list|remote -v)$/i,
  /^(node|npm|python|py|git|java|gcc|code)\s+--version$/i,
  /^wsl\s+(--status|--list(\s+--verbose)?)$/i,
  /^nvidia-smi$/i,
];

const isSafeCommand = (command) => !UNSAFE.test(command) && SAFE.some((rule) => rule.test(command.trim()));

module.exports = { isSafeCommand };
