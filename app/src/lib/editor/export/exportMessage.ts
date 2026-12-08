/**
 * The toast after several files were exported. `path` is the first file written:
 * a desktop export names its folder, a web download is a bare file name.
 */
export function exportedFilesMessage(count: number, path: string): string {
  const folder = path.replace(/[\\/][^\\/]*$/, "");
  return folder === path
    ? `Exported ${count} files`
    : `Exported ${count} files to ${folder}`;
}
