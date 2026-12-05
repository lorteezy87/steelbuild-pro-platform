import { describe, expect, it } from "vitest";
import {
  createRefusal,
  folderAndDescendants,
  folderLabel,
  folderName,
  folderPath,
  folderTree,
  moveRefusal,
  FOLDER_DEPTH_MAX,
  type Folder,
} from "./documentFolders";

const folders: Folder[] = [
  { id: 1, parentId: null, name: "Drawings" },
  { id: 2, parentId: 1, name: "Erection" },
  { id: 3, parentId: 2, name: "Rev 2" },
  { id: 4, parentId: null, name: "Submittals" },
  { id: 5, parentId: 1, name: "Contract" },
  { id: 6, parentId: null, name: "10 Closeout" },
  { id: 7, parentId: null, name: "2 Safety" },
];

describe("document folders", () => {
  it("cleans a name and refuses ones a file system cannot hold", () => {
    expect(folderName("  Shop   drawings ")).toEqual({ name: "Shop drawings" });
    for (const bad of [
      "",
      "   ",
      "a/b",
      "a\\b",
      "what?",
      "..",
      "x".repeat(121),
    ])
      expect(folderName(bad)).toHaveProperty("error");
  });

  it("knows the path, the label and everything inside a folder", () => {
    expect(folderPath(folders, 3).map(f => f.name)).toEqual([
      "Drawings",
      "Erection",
      "Rev 2",
    ]);
    expect(folderLabel(folders, 3)).toBe("Drawings / Erection / Rev 2");
    expect(folderLabel(folders, null)).toBe("Top level");
    expect(folderAndDescendants(folders, 1).sort()).toEqual([1, 2, 3, 5]);
  });

  it("orders each level by name, with numbers as numbers", () => {
    const tree = folderTree(folders);
    expect(tree.map(n => n.name)).toEqual([
      "2 Safety",
      "10 Closeout",
      "Drawings",
      "Submittals",
    ]);
    const drawings = tree.find(n => n.id === 1)!;
    expect(drawings.children.map(n => n.name)).toEqual([
      "Contract",
      "Erection",
    ]);
    expect(drawings.children[1].children[0]).toMatchObject({
      name: "Rev 2",
      depth: 3,
    });
  });

  it("refuses a second folder with the same name in the same place, whatever the case", () => {
    expect(createRefusal(folders, 1, "erection")).toMatch(/already here/);
    expect(createRefusal(folders, 4, "Erection")).toBeNull();
    expect(createRefusal(folders, null, "drawings")).toMatch(/already here/);
    expect(createRefusal(folders, 99, "New")).toMatch(/no longer exists/);
  });

  it("refuses to nest deeper than the limit", () => {
    const chain: Folder[] = Array.from(
      { length: FOLDER_DEPTH_MAX },
      (_, i) => ({
        id: i + 1,
        parentId: i ? i : null,
        name: `L${i + 1}`,
      })
    );
    expect(createRefusal(chain, FOLDER_DEPTH_MAX, "Too deep")).toMatch(
      /levels deep/
    );
    expect(createRefusal(chain, FOLDER_DEPTH_MAX - 1, "Fits")).toBeNull();
    // Moving a folder that has folders inside it counts the whole branch.
    const extra = [
      ...chain.slice(0, 6),
      { id: 20, parentId: null, name: "Branch" },
      { id: 21, parentId: 20, name: "Leaf" },
      { id: 22, parentId: 21, name: "Leaflet" },
    ];
    expect(moveRefusal(extra, 20, 6)).toMatch(/levels deep/);
    expect(moveRefusal(extra, 20, 5)).toBeNull();
  });

  it("refuses to move a folder into itself or into a folder inside it", () => {
    expect(moveRefusal(folders, 1, 1)).toMatch(/into itself/);
    expect(moveRefusal(folders, 1, 3)).toMatch(/into itself/);
    expect(moveRefusal(folders, 3, 4)).toBeNull();
    expect(moveRefusal(folders, 2, null)).toBeNull();
    expect(moveRefusal(folders, 2, 1)).toBeNull();
  });

  it("refuses a move that would put two folders with one name together", () => {
    const more = [...folders, { id: 8, parentId: 4, name: "Erection" }];
    expect(moveRefusal(more, 8, 1)).toMatch(/already there/);
  });

  it("survives a parent loop in bad data without hanging", () => {
    const loop: Folder[] = [
      { id: 1, parentId: 2, name: "A" },
      { id: 2, parentId: 1, name: "B" },
    ];
    expect(folderPath(loop, 1).length).toBeLessThanOrEqual(2);
    expect(folderAndDescendants(loop, 1).sort()).toEqual([1, 2]);
  });
});
