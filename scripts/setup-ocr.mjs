import { execFileSync } from "node:child_process";
if (process.platform === "win32") {
  execFileSync(
    "wsl",
    ["-d", "Ubuntu", "-u", "root", "--", "apt-get", "update"],
    { stdio: "inherit", windowsHide: true }
  );
  execFileSync(
    "wsl",
    [
      "-d",
      "Ubuntu",
      "-u",
      "root",
      "--",
      "apt-get",
      "install",
      "-y",
      "tesseract-ocr",
      "tesseract-ocr-eng",
      "python3-pil",
    ],
    { stdio: "inherit", windowsHide: true }
  );
} else {
  console.log(
    "Install tesseract-ocr, tesseract-ocr-eng and python3-pil with your operating system package manager."
  );
}
console.log(
  "OCR uses the installed English model. Reading drawings requires no internet connection or API key."
);
