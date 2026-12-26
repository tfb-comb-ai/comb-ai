








export function disposeOutsideReact(dispose: () => void): void {
  setTimeout(() => {
    try {
      dispose();
    } catch (error) {
      console.warn("[office] 编辑器释放失败", error);
    }
  }, 0);
}
