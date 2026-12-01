/**
 * What the window shows while no project is open: open a folder, pick a recent project, or try
 * the example. Dropping a project folder anywhere also works (see FileDropOverlay).
 */
import { runCommand } from "../commands/registry.js";
import { FolderIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { folderName, openProjectFolder, parentPath, useRecent } from "../project.js";

export function StartScreen() {
  const recent = useRecent();
  return (
    <div className="k-start" data-start-screen>
      <div className="k-start-inner">
        <div className="k-start-icon" aria-hidden="true">
          <FolderIcon />
        </div>
        <h1 className="k-start-title">Open a project</h1>
        <p className="k-start-body">
          A project is a folder with a project.json file. Pick one, or drop it anywhere in this
          window.
        </p>
        <div className="k-start-actions">
          <Button
            variant="primary"
            tooltip="Open project"
            shortcut="Ctrl+O"
            onClick={() => void runCommand("file.open")}
          >
            Open project…
          </Button>
          <Button onClick={() => void runCommand("file.openExample")}>Open example</Button>
        </div>
        <section className="k-start-recent" aria-labelledby="k-start-recent-title">
          <h2 className="k-start-recent-title" id="k-start-recent-title">
            Recent
          </h2>
          {recent.length === 0 ? (
            <p className="k-start-recent-empty">Projects you open show up here.</p>
          ) : (
            <ul className="k-start-recent-list">
              {recent.map((dir) => (
                <li key={dir}>
                  <button
                    type="button"
                    className="k-start-recent-item"
                    title={dir}
                    onClick={() => void openProjectFolder(dir)}
                  >
                    <span className="k-start-recent-name">{folderName(dir)}</span>
                    <span className="k-start-recent-path">{parentPath(dir)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
