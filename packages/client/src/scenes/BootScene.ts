import Phaser from "phaser";

export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: "BootScene" });
  }

  create(): void {
    const { width, height } = this.cameras.main;

    this.add
      .text(width / 2, height / 2 - 60, "MYSTERYSCAPES", {
        fontSize: "48px",
        fontFamily: "Georgia, serif",
        color: "#e8d44d",
        stroke: "#000",
        strokeThickness: 4,
      })
      .setOrigin(0.5);

    this.add
      .text(width / 2, height / 2, "Co-op Escape Room Mystery", {
        fontSize: "20px",
        color: "#aaa",
      })
      .setOrigin(0.5);

    const loadText = this.add
      .text(width / 2, height / 2 + 60, "Loading...", {
        fontSize: "16px",
        color: "#666",
      })
      .setOrigin(0.5);

    this.time.delayedCall(500, () => {
      loadText.setText("Click to continue");
      this.input.once("pointerdown", () => {
        this.scene.start("MenuScene");
      });
    });
  }
}
