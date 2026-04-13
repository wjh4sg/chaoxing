# 超星签到小程序

这是一个基于微信云开发写的小程序练手项目，前端负责课程和活动展示，核心业务逻辑集中在 `cloudfunctions/chaoxing` 云函数中。项目一期已经包含登录、课程查询、活动查询、位置签到、签到码签到和账号管理等能力。

## 项目简介

这个项目本质上是在模仿超星相关签到流程，主要目的是熟悉微信小程序、云函数调用、页面状态管理和一套完整业务流的拆分方式。小程序使用云函数代替前端直连接口，敏感信息和会话状态都保存在云端。当前仓库只保留业务页面与 `chaoxing` 云函数，starter 的示例页面和 quickstart 云函数已移除。

理论上，这类流程本身也可以通过更直接的网络请求分析和参数改写去复现；我这里选择写成小程序，更多是为了练手和跑通完整链路。现在这个仓库作为公开存档保留，我也不打算继续往下写了。

## 目录结构

- `miniprogram/`：小程序前端页面、服务层与工具函数
- `cloudfunctions/chaoxing/`：超星登录、课程、活动与签到相关云函数

## GitHub 公开版说明

- `project.config.json` 默认使用微信开发者工具提供的 `touristappid`，方便公开仓库直接分享。
- `project.private.config.json` 已加入 `.gitignore`，本地 AppID、编译设置和个人开发配置不会上传。
- `miniprogram/envList.js` 默认不写入真实云环境 ID，导入项目后请按自己的环境补齐。
- 账号密码、会话 cookies 和加密密钥不保存在仓库内，统一放在云端或本地开发环境中。

## 开发准备

1. 在微信开发者工具中把项目的 `AppID` 改成你自己的小程序 `AppID`。
2. 在微信开发者工具中开通云开发，并创建一个云环境。
3. 打开 `miniprogram/envList.js`，把 `envId` 配置成你的云环境 ID。
4. 在云函数环境变量中配置 `CHAOXING_AES_KEY`，用于账号信息加密。
5. 在云数据库中创建集合 `cx_accounts` 和 `cx_operation_logs`。

## 维护状态

- 当前仓库仅保留运行所需核心代码，开发过程中的测试、内部规则和规划文档已移除。
- 项目定位是练手和归档展示，不再继续完善，也不会继续扩展新功能。
- 如果你打算继续二次开发，建议先补回自己的测试与部署脚本。

## 部署步骤

1. 在微信开发者工具中右键部署 `cloudfunctions/chaoxing` 云函数。
2. 编译小程序，确认 `pages/login/index` 是入口页，后续页面可正常跳转。
3. 用一个真实超星账号完成登录测试，确认账号会保存到云端。
4. 依次验证课程列表、活动列表、位置签到和签到码签到。

## 一期功能清单

- 超星账号登录，并把账号数据保存到云端。
- 账号列表查看、切换默认账号和删除账号。
- 课程列表拉取与课程详情进入活动列表。
- 活动列表识别位置签到与签到码签到两种类型。
- 位置签到提交纬度、经度和地址。
- 签到码签到提交活动 ID 和签到码。
- 操作日志写入 `cx_operation_logs`。

## 相关说明

- 前端页面：`miniprogram/pages/login`、`miniprogram/pages/courses`、`miniprogram/pages/activities`、`miniprogram/pages/account`
- 云函数入口：`cloudfunctions/chaoxing/index.js`
- 云数据库集合：`cx_accounts`、`cx_operation_logs`

