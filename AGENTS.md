# 协作规则

- 每次改动完成后，清理这次留下的临时产物：停掉调试用的本地服务（如 `npm run dev`、`npm run live`），删除临时文件和调试代码。
- 改动提交到主分支 `main`。在 worktree 分支上提交后，fast-forward 合并到主仓库的 `main`。
- 如果这次改动创建了 PR，合并该 PR。
