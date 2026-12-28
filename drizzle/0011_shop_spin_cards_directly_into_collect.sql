UPDATE owned SET claimed = 1
WHERE claimed = 0
  AND source IN ('Shop 开包', '单人池', '特别售卖', 'Spin 成功');
