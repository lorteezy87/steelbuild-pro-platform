/**
 * Named browser tabs for content that leaves the app screen. A named target is reused: the next file or print
 * preview replaces the previous one instead of opening yet another tab. (Do not add rel="noopener"/"noreferrer"
 * to these links: browsers then ignore the name and open a new tab every time. All such links are same-origin.)
 */
export const FILE_TAB = "steelbuild-file";
export const PRINT_TAB = "steelbuild-print";
