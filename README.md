# 田间巡检记录助手

农技员在田间进行作物长势巡检、病虫害调查和农事记录，支持离线拍摄、GPS定位标记和恢复草稿，返回工作站后同步上传巡检成果。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 地块档案 | `plot` | 地块 | 地块编号、种植作物、播种日期 |
| 田间巡检 | `inspection` | 巡检记录 | 巡检日期、作物阶段、长势评分 |
| 病虫害记录 | `pest` | 虫害记录 | 发现日期、病虫种类、发生程度 |
| 植保措施 | `treatment` | 防治记录 | 药剂名称、施药用量、施用日期 |
| 施肥管理 | `fertilizer` | 施肥记录 | 肥料名称、施肥方式、用量公斤 |
| 灌溉记录 | `irrigation` | 浇灌记录 | 灌溉方式、水量立方、灌溉日期 |
| 生长监测 | `growth` | 监测数据 | 株高厘米、叶片数量、果穗状态 |
| 播种记录 | `sowing` | 播种档案 | 种子品种、播种方式、播种密度 |
| 土壤检测 | `soil` | 检测报告 | 取样地点、pH值、有机质 |
| 收割测产 | `harvest` | 测产记录 | 地块编号、理论亩产、实际亩产 |
| 离线草稿 | `draft` | 草稿箱 | 草稿类型、创建时间、最后编辑 |
| 同步队列 | `sync_queue` | 待同步 | 记录类型、数据大小、创建时间 |
| 设备管理 | `equipment` | 设备档案 | 设备名称、设备型号、购置日期 |
| 任务派发 | `task_assign` | 巡检任务 | 任务内容、执行人员、批次编号、覆盖地块、交接确认状态、接班人、关联回执 |
| GPS标点 | `marker` | 坐标标记 | 经度坐标、纬度坐标、标记描述 |
| 影像相册 | `photo_album` | 照片记录 | 拍摄时间、拍摄地点、影像描述 |
| 总结报告 | `report` | 巡检报告 | 报告周期、覆盖地块、批次编号、关联任务、草稿修改人、正式签发人 |
| 签发申请 | `sign_apply` | 签发申请 | 申请编号、批次编号、发起人、设备标识、正式签发人、交接接手人 |
| 签发回执 | `sign_receipt` | 签发回执 | 回执编号、批次编号、关联任务、关联报告、正式签发人、签发设备 |
| 离线缓存 | `offline_cache` | 缓存数据 | 数据模块、缓存时间、数据大小 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-patrol:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。

## 巡检报告移动签发

移动签发入口：`/mobile.html`（独立手机页，与主工作台共享 `localStorage` 中的
`field-patrol:entries`，纯前端实现，规则集中在 `src/domain/signing.ts`）。

业务口径与对应实现：

- **交接确认资格**：巡田负责人在「任务派发」凭接手信息确认归属（`confirmHandover`）。
  未交接时仅原负责人可签发；已交接后仅登记的接班人可签发，其他人只能查看草稿
  （`signingEligibility` / `reportAccess`）。
- **签发范围核对**：报告的批次编号必须与巡检任务一致，且覆盖地块集合与任务实际地块
  完全相同才放行（`scopeMatches`，按地块编号集合比较，分隔符差异不影响判定）。
- **离线签发与重放**：现场离线签发只登记「待重放」申请（`sign_apply`），不生成回执；
  同设备同批次重复离线签发幂等复用。联网后 `replaySign` 重放成立正式回执
  （`sign_receipt`）。
- **锁屏丢失回执 / 两次签发冲突**：重放时若同批次已有有效回执（旧签发其实已成立），
  该申请判「冲突」且不新增回执，任务直接按旧回执收尾；旧签发未成立的，由有资格的
  接班人继续重放办理。冲突或未生效的申请可用「恢复补发申请」重新打开为待重放。
- **唯一正式回执**：同一份报告（同批次）无论在线、离线重放还是补发多少次，
  最多保留一个 `有效` 回执（`findValidReceipt` 幂等保护）。
- **分别可追溯**：报告的「草稿修改人」与「正式签发人」分开留痕；`traceBatch`
  可按批次回查发起人、正式签发人、没生效申请的交接接手人。
- **收尾挂起**：任务派发的「办理收尾」必须存在同批次有效签发回执且范围匹配，
  否则在 `local-service.ts` 的 hold 规则处被挂起；收尾后回执编号回写到任务。

手机页内置「模拟手机锁屏」按钮，可复现：原负责人签发页锁屏丢失回执 → 切换到接班人
交接确认 → 重放/冲突 → 凭回执收尾 → 恢复原申请的完整流程。种子数据中
`BATCH-2026Q3`（任务 TASK-0001 / 报告 REPO-0004 / 待重放申请 SIGN-A-0002）
即为该场景的初始数据。
