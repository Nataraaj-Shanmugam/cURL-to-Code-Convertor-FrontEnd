/**
 * A row's Edit / Delete buttons: always on screen, in the muted text colour so a column of them stays quiet. They
 * used to show on hover only, so nothing told the user that a value can be edited. Delete turns red when it is
 * pointed at or focused.
 */
export const ROW_ACTION = "text-muted-foreground hover:text-foreground";
export const ROW_DELETE =
  "text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive";
