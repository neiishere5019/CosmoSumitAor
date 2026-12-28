-- 只有 Reward（Ranking 奖励 Premier）需要领取（未领取紫框 Receive all）；
-- 其他所有来源（Shop/Spin/Grid/Unit/Pass+/签售/传送接收等）都直接进 Collect。
-- 存量非 Reward 未领取一并放行，Reward 的未领取保留紫框。
UPDATE owned SET claimed = 1
WHERE claimed = 0 AND source NOT LIKE 'Ranking 奖励%';
