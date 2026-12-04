// Testing file: file.tsx - using vitest
import { deleteFile, listFiles, renameFile, unzip, moveFile } from "server/file/file";
import * as fs from "fs";
import { rename } from "node:fs/promises";
import * as path from "path";
import { fileURLToPath } from "url";

vi.mock("node:fs/promises", { spy: true });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const staticTestDir = `${process.env.STATIC_DIR}/vitestTest`;

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});

beforeAll(async () => {
  //create test directory
  await fs.promises.mkdir(staticTestDir, { recursive: true }).catch(console.error);
});

beforeEach(async () => {
  vi.clearAllMocks(); // clear call count
});

afterAll(async () => {
  vi.restoreAllMocks();
  // clean up anything inside the test directory
  fs.rmSync(staticTestDir, { recursive: true, force: true });
  //last test uploaded a zip file to the root of the static directory, delete this if it still exists
  if (fs.existsSync(path.join(staticTestDir, "../static/testZip.zip"))) {
    fs.rmSync(path.join(staticTestDir, "../static/testZip.zip"));
  }
});

describe("File Functions", () => {
  describe("Rename File", () => {
    test("File Rename: Success", async () => {
      fs.writeFileSync(path.join(staticTestDir, "test.txt"), "test content");
      const fileRenamed = await renameFile("vitestTest", "test.txt", "testRenamed.txt");
      expect(fileRenamed).toBe(true);
    });

    test("File Rename: Failure", async () => {
      const fileRenamed = await renameFile("doesNotExist", "test.txt", "test2.txt");
      expect(fileRenamed).toBe(false);
    });
  });

  describe("List Files", () => {
    test("List Files: Success", async () => {
      const files = await listFiles("vitestTest");
      expect(files).toEqual([
        {
          fileCount: 1,
          isDir: false,
          name: "testRenamed.txt",
          size: 12,
        },
      ]);
    });

    test("List Files with a Directory", async () => {
      // Make a second directory
      const staticTestDir2 = `${process.env.STATIC_DIR}/vitestTest/testDir`;
      await fs.promises.mkdir(staticTestDir2, { recursive: true }).catch(console.error);

      const files = await listFiles("vitestTest");
      expect(files).toEqual([
        {
          fileCount: 0,
          isDir: true,
          name: "testDir",
          size: 0,
        },
        {
          fileCount: 1,
          isDir: false,
          name: "testRenamed.txt",
          size: 12,
        },
      ]);
    });

    test("List Files: Failure", async () => {
      const files = await listFiles("badPathDoesNotExist");
      expect(files).toEqual(null);
    });
  });

  describe("Delete File", () => {
    test("Delete File: Success", async () => {
      const testFile = path.join(staticTestDir, "testDeleteMe.txt");
      fs.writeFileSync(testFile, "test");
      const fileDeleted = await deleteFile("vitestTest/testDeleteMe.txt");
      expect(fileDeleted).toBe(true);
    });

    test("Delete File: Failure", async () => {
      const fileDeleted = await deleteFile(path.join(staticTestDir, "doesNotExist.txt"));
      expect(fileDeleted).toBe(false);
    });
  });

  describe("Unzip File", () => {
    test("Unzip File: Success", async () => {
      const testZipFile = path.join(__dirname, `./fixtures/static/testZip.zip`);
      fs.copyFileSync(testZipFile, path.join(staticTestDir, "../testUnzip.zip"));

      await unzip("testUnzip.zip", "vitestTest", "testUnzipContents");
      expect(fs.existsSync(path.join(staticTestDir, "../testUnzip.zip"))).toBe(false);
      expect(fs.existsSync(path.join(staticTestDir, "/testUnzipContents/testFile.txt"))).toBe(true);
    });

    test("Unzip File: skips macOS metadata files", async () => {
      const testZipFile = path.join(__dirname, `./fixtures/static/testZipMacOs.zip`);
      fs.copyFileSync(testZipFile, path.join(staticTestDir, "../testUnzipMacOs.zip"));

      await unzip("testUnzipMacOs.zip", "vitestTest", "testUnzipMacOsContents");
      expect(fs.readdirSync(path.join(staticTestDir, "testUnzipMacOsContents"))).toEqual([
        "testFile.txt",
      ]);
    });

    test("Unzip File: Failure zip file doesn't exist", async () => {
      await expect(
        unzip("testZipDoesNotExist.zip", "vitestTest", "testZipContentsDoesNotExist")
      ).rejects.toThrow();
      expect(fs.existsSync(path.join(staticTestDir, "/testZipContentsDoesNotExist/"))).toBe(false);
    });

    test("Unzip File: Failure preserves an existing destination", async () => {
      const destination = path.join(staticTestDir, "existingZipContents");
      fs.mkdirSync(destination);
      fs.writeFileSync(path.join(destination, "existing.txt"), "existing asset");

      await expect(
        unzip("testZipDoesNotExist.zip", "vitestTest", "existingZipContents")
      ).rejects.toThrow();

      expect(fs.readFileSync(path.join(destination, "existing.txt"), "utf8")).toBe(
        "existing asset"
      );
    });
  });

  describe("Move File", () => {
    test("Move File: Success", async () => {
      const testZipFile = path.join(__dirname, `./fixtures/static/testZip.zip`);

      const src = path.join(staticTestDir, "../testUnzip.zip");
      const dst = path.join(staticTestDir, "testUnzipContents", "testUnzip.zip");

      fs.copyFileSync(testZipFile, src);

      expect(fs.existsSync(dst)).toBe(false);
      await moveFile("testUnzip.zip", "vitestTest", "testUnzipContents");
      expect(fs.existsSync(dst)).toBe(true);
      expect(fs.existsSync(src)).toBe(false);

      const deletedFile = await deleteFile("vitestTest/testUnzipContents/testUnzip.zip");
      expect(deletedFile).toBe(true);
    });

    test("Move File: replaces an existing file with the destination name", async () => {
      const destinationDirectory = path.join(staticTestDir, "moveOverwrite");
      fs.mkdirSync(destinationDirectory, { recursive: true });
      fs.writeFileSync(path.join(destinationDirectory, "upload.txt"), "existing");
      fs.writeFileSync(path.join(staticTestDir, "staged-upload.txt"), "replacement");

      await moveFile("vitestTest/staged-upload.txt", "vitestTest", "moveOverwrite", "upload.txt");

      expect(fs.readFileSync(path.join(destinationDirectory, "upload.txt"), "utf8")).toBe(
        "replacement"
      );
      expect(fs.existsSync(path.join(staticTestDir, "staged-upload.txt"))).toBe(false);
      expect(fs.readdirSync(destinationDirectory)).toEqual(["upload.txt"]);
    });

    test("Move File: retries a transient rename error without deleting the existing file", async () => {
      const destination = path.join(staticTestDir, "locked-upload.txt");
      fs.writeFileSync(destination, "existing");
      fs.writeFileSync(path.join(staticTestDir, "staged-retry.txt"), "replacement");
      const code = process.platform === "win32" ? "EPERM" : "EBUSY";
      const mockedRename = vi.mocked(rename).mockImplementationOnce(async () => {
        expect(fs.readFileSync(destination, "utf8")).toBe("existing");
        throw Object.assign(new Error("File is busy"), { code });
      });

      await moveFile("vitestTest/staged-retry.txt", "vitestTest", undefined, "locked-upload.txt");

      expect(mockedRename).toHaveBeenCalledTimes(2);
      expect(fs.readFileSync(destination, "utf8")).toBe("replacement");
      expect(fs.existsSync(path.join(staticTestDir, "staged-retry.txt"))).toBe(false);
    });

    test("Unzip File: Failure zip file doesn't exist", async () => {
      await expect(
        moveFile("testZipDoesNotExist.zip", "vitestTest", "testZipContentsDoesNotExist")
      ).rejects.toThrow();

      const dst = path.join(
        staticTestDir,
        "testZipContentsDoesNotExist",
        "testZipDoesNotExist.zip"
      );

      expect(fs.existsSync(dst)).toBe(false);
    });
  });
});
