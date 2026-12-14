-- Read only. Any row from the first three queries blocks deployment.
-- The first row identifies the same record as the corresponding migration guard.

-- Inconsistent kitchen ancestry
SELECT k.tenant_id,k.restaurant_order_id AS order_id FROM kitchen_order_items i
JOIN kitchen_orders k ON k.id=i.kitchen_order_id
JOIN restaurant_order_items l ON l.id=i.restaurant_order_item_id
WHERE i.tenant_id<>k.tenant_id OR i.tenant_id<>l.tenant_id OR k.restaurant_order_id<>l.order_id
ORDER BY 1,2;

-- Contradictory restaurant references
SELECT o.tenant_id,o.id AS order_id FROM restaurant_orders o
LEFT JOIN sales s ON s.id=o.sale_id
LEFT JOIN customers c ON c.id=o.customer_id
LEFT JOIN users u ON u.id=o.server_id
WHERE s.tenant_id<>o.tenant_id OR s.branch_id<>o.branch_id OR s.restaurant_order_id<>o.id
   OR c.tenant_id<>o.tenant_id OR u.tenant_id<>o.tenant_id
UNION ALL
SELECT o.tenant_id,o.id AS order_id FROM sales s JOIN restaurant_orders o ON o.id=s.restaurant_order_id
WHERE s.tenant_id<>o.tenant_id OR s.branch_id<>o.branch_id
   OR (NOT s.is_return AND s.status<>'void' AND o.sale_id<>s.id)
ORDER BY 1,2;

-- Ambiguous or unsafe restaurant table assignment
SELECT t.tenant_id,t.id AS table_id FROM restaurant_orders o JOIN restaurant_tables t ON t.id=o.table_id
WHERE o.tenant_id<>t.tenant_id OR (o.status IN ('open','closed') AND
  (o.order_type<>'dine_in' OR t.status<>'occupied' OR t.current_order_id<>o.id OR
   NOT EXISTS (SELECT 1 FROM restaurant_order_items l
     WHERE l.tenant_id=o.tenant_id AND l.order_id=o.id AND l.quantity>0)))
UNION ALL
SELECT t.tenant_id,t.id AS table_id FROM restaurant_tables t JOIN restaurant_orders o ON o.id=t.current_order_id
WHERE t.tenant_id<>o.tenant_id OR o.table_id IS DISTINCT FROM t.id OR t.status<>'occupied'
   OR o.status NOT IN ('open','closed') OR o.order_type<>'dine_in'
UNION ALL
SELECT tenant_id,table_id FROM restaurant_orders WHERE status IN ('open','closed') AND table_id IS NOT NULL
GROUP BY tenant_id, table_id HAVING count(*)>1
ORDER BY 1,2;

-- Informational only. Before 0167 the submitted_quantity column does not exist.
SELECT i.tenant_id, count(*) - count(DISTINCT i.restaurant_order_item_id) AS extras
FROM kitchen_order_items i
JOIN kitchen_orders k ON k.tenant_id=i.tenant_id AND k.id=i.kitchen_order_id
JOIN restaurant_orders o ON o.tenant_id=k.tenant_id AND o.id=k.restaurant_order_id
WHERE o.status IN ('open','closed') AND (to_jsonb(i)->>'submitted_quantity') IS NULL
GROUP BY i.tenant_id HAVING count(*) > count(DISTINCT i.restaurant_order_item_id)
ORDER BY i.tenant_id;
