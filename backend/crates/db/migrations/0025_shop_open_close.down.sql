DELETE FROM app.role_permissions WHERE permission_code = 'attendance.shop.manage';
DELETE FROM app.permissions WHERE code = 'attendance.shop.manage';
DROP TABLE app.shop_events;
