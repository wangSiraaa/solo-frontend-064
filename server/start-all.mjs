// 一键拉起三面服务（公开/运维/审批）。
import { loadOrCreateTokens } from './config.mjs';
import { startPublicServer } from './public-server.mjs';
import { startOpsServer } from './ops-server.mjs';
import { startApprovalServer } from './approval-server.mjs';

const tokens = loadOrCreateTokens();
startPublicServer();
startOpsServer(tokens);
startApprovalServer(tokens);
console.log('受权令牌已写入 .runtime/tokens.json（本机演示用，勿提交入库）。');
