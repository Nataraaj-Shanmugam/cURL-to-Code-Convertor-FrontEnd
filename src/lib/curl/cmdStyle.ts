const CMD_STYLE = /[ \t]\^(?:"|\r?\n)/;

/** Whether a command is written for Windows cmd (^" quotes, ^ at a line's end). */
export const isCmdStyle = (command: string): boolean =>
  (command.includes('^"') || command.includes("^\n") || command.includes("^\r")) &&
  (command.startsWith('^"') || CMD_STYLE.test(command));
