-- Ability Automation ERP – Microsoft SQL Server schema (generated from application models)
-- Run on an empty database, e.g. CREATE DATABASE ABILITY_ERP; USE ABILITY_ERP;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE TABLE audit_logs (
	id INTEGER NOT NULL IDENTITY, 
	user_id INTEGER NULL, 
	username VARCHAR(60) NULL, 
	department VARCHAR(10) NULL, 
	module VARCHAR(40) NOT NULL, 
	record_id NVARCHAR(60) NULL, 
	order_id INTEGER NULL, 
	order_no VARCHAR(40) NULL, 
	event_type VARCHAR(40) NOT NULL, 
	previous_value NVARCHAR(max) NULL, 
	new_value NVARCHAR(max) NULL, 
	ip_address VARCHAR(64) NULL, 
	device_info NVARCHAR(300) NULL, 
	remarks NVARCHAR(1000) NULL, 
	created_at DATETIME NOT NULL, 
	prev_hash VARCHAR(64) NOT NULL, 
	entry_hash VARCHAR(64) NOT NULL, 
	PRIMARY KEY (id)
);
CREATE INDEX ix_audit_logs_order_id ON audit_logs (order_id);
CREATE INDEX ix_audit_module_time ON audit_logs (module, created_at);
CREATE INDEX ix_audit_logs_event_type ON audit_logs (event_type);
CREATE INDEX ix_audit_logs_user_id ON audit_logs (user_id);
CREATE INDEX ix_audit_logs_created_at ON audit_logs (created_at);
GO

CREATE TABLE departments (
	id INTEGER NOT NULL IDENTITY, 
	code VARCHAR(10) NOT NULL, 
	name NVARCHAR(100) NOT NULL, 
	description NVARCHAR(500) NULL, 
	data_scope VARCHAR(20) NOT NULL, 
	commercial_access BIT NOT NULL, 
	is_active BIT NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (code)
);
GO

CREATE TABLE document_categories (
	code VARCHAR(20) NOT NULL, 
	sort_order INTEGER NOT NULL, 
	name NVARCHAR(100) NOT NULL, 
	folder_name VARCHAR(80) NOT NULL, 
	view_departments VARCHAR(200) NOT NULL, 
	upload_departments VARCHAR(200) NOT NULL, 
	is_mandatory BIT NOT NULL, 
	PRIMARY KEY (code)
);
GO

CREATE TABLE leave_types (
	id INTEGER NOT NULL IDENTITY, 
	code VARCHAR(10) NOT NULL, 
	name NVARCHAR(60) NOT NULL, 
	annual_quota NUMERIC(5, 1) NOT NULL, 
	carry_forward BIT NOT NULL, 
	is_active BIT NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (code)
);
GO

CREATE TABLE sequences (
	id INTEGER NOT NULL IDENTITY, 
	name VARCHAR(30) NOT NULL, 
	period VARCHAR(20) NOT NULL, 
	last_value INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_seq UNIQUE (name, period)
);
GO

CREATE TABLE store_bins (
	id INTEGER NOT NULL IDENTITY, 
	bin_code VARCHAR(30) NOT NULL, 
	name NVARCHAR(150) NOT NULL, 
	warehouse NVARCHAR(80) NOT NULL, 
	location_hint NVARCHAR(200) NULL, 
	is_active BIT NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (bin_code)
);
GO

CREATE TABLE roles (
	id INTEGER NOT NULL IDENTITY, 
	name NVARCHAR(100) NOT NULL, 
	department_id INTEGER NOT NULL, 
	level VARCHAR(20) NOT NULL, 
	description NVARCHAR(500) NULL, 
	is_active BIT NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (name), 
	FOREIGN KEY(department_id) REFERENCES departments (id)
);
GO

CREATE TABLE role_permissions (
	id INTEGER NOT NULL IDENTITY, 
	role_id INTEGER NOT NULL, 
	module VARCHAR(40) NOT NULL, 
	action VARCHAR(20) NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_role_perm UNIQUE (role_id, module, action), 
	FOREIGN KEY(role_id) REFERENCES roles (id)
);
CREATE INDEX ix_role_permissions_role_id ON role_permissions (role_id);
GO

CREATE TABLE users (
	id INTEGER NOT NULL IDENTITY, 
	employee_code VARCHAR(20) NOT NULL, 
	username VARCHAR(60) NOT NULL, 
	email VARCHAR(120) NULL, 
	full_name NVARCHAR(120) NOT NULL, 
	phone VARCHAR(20) NULL, 
	designation NVARCHAR(100) NULL, 
	department_id INTEGER NOT NULL, 
	role_id INTEGER NOT NULL, 
	password_hash VARCHAR(100) NOT NULL, 
	mfa_secret VARCHAR(64) NULL, 
	mfa_enabled BIT NOT NULL, 
	is_active BIT NOT NULL, 
	failed_attempts INTEGER NOT NULL, 
	locked_until DATETIME NULL, 
	must_change_password BIT NOT NULL, 
	last_login_at DATETIME NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (employee_code), 
	UNIQUE (username), 
	FOREIGN KEY(department_id) REFERENCES departments (id), 
	FOREIGN KEY(role_id) REFERENCES roles (id)
);
CREATE INDEX ix_users_department_id ON users (department_id);
GO

CREATE TABLE appraisal_cycles (
	id INTEGER NOT NULL IDENTITY, 
	code VARCHAR(30) NOT NULL, 
	name NVARCHAR(150) NOT NULL, 
	period VARCHAR(15) NOT NULL, 
	start_date DATETIME NOT NULL, 
	end_date DATETIME NOT NULL, 
	self_review_due DATETIME NULL, 
	manager_review_due DATETIME NULL, 
	status VARCHAR(15) NOT NULL, 
	description NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (code), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_cycle_status ON appraisal_cycles (status);
GO

CREATE TABLE attendance_month_locks (
	id INTEGER NOT NULL IDENTITY, 
	year INTEGER NOT NULL, 
	month INTEGER NOT NULL, 
	locked_at DATETIME NOT NULL, 
	locked_by INTEGER NULL, 
	auto_locked BIT NOT NULL, 
	unlocked_at DATETIME NULL, 
	unlocked_by INTEGER NULL, 
	unlock_reason NVARCHAR(max) NULL, 
	PRIMARY KEY (id), 
	UNIQUE (year, month), 
	FOREIGN KEY(locked_by) REFERENCES users (id), 
	FOREIGN KEY(unlocked_by) REFERENCES users (id)
);
GO

CREATE TABLE backup_snapshots (
	id INTEGER NOT NULL IDENTITY, 
	snapshot_name VARCHAR(100) NOT NULL, 
	scope VARCHAR(30) NOT NULL, 
	target_kind VARCHAR(30) NOT NULL, 
	file_path NVARCHAR(500) NOT NULL, 
	size_bytes INTEGER NOT NULL, 
	sha256 VARCHAR(64) NULL, 
	notes NVARCHAR(max) NULL, 
	status VARCHAR(20) NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (snapshot_name), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
GO

CREATE TABLE customers (
	id INTEGER NOT NULL IDENTITY, 
	customer_code VARCHAR(30) NOT NULL, 
	name NVARCHAR(200) NOT NULL, 
	customer_type VARCHAR(30) NULL, 
	industry NVARCHAR(100) NULL, 
	gstin VARCHAR(20) NULL, 
	pan VARCHAR(12) NULL, 
	address NVARCHAR(500) NULL, 
	city NVARCHAR(80) NULL, 
	state NVARCHAR(80) NULL, 
	pincode VARCHAR(10) NULL, 
	country NVARCHAR(60) NOT NULL, 
	contact_person NVARCHAR(120) NULL, 
	contact_email VARCHAR(120) NULL, 
	contact_phone VARCHAR(20) NULL, 
	payment_terms NVARCHAR(300) NULL, 
	credit_limit NUMERIC(18, 2) NULL, 
	is_active BIT NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (customer_code), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_customers_name ON customers (name);
GO

CREATE TABLE employees (
	id INTEGER NOT NULL IDENTITY, 
	employee_id VARCHAR(20) NOT NULL, 
	user_id INTEGER NULL, 
	full_name NVARCHAR(200) NOT NULL, 
	date_of_birth DATETIME NULL, 
	gender VARCHAR(10) NULL, 
	marital_status VARCHAR(20) NULL, 
	blood_group VARCHAR(5) NULL, 
	personal_email NVARCHAR(150) NULL, 
	personal_phone NVARCHAR(30) NULL, 
	pan VARCHAR(10) NULL, 
	aadhar VARCHAR(12) NULL, 
	passport_no VARCHAR(20) NULL, 
	address_line1 NVARCHAR(300) NULL, 
	address_line2 NVARCHAR(300) NULL, 
	city NVARCHAR(100) NULL, 
	state NVARCHAR(100) NULL, 
	pincode VARCHAR(10) NULL, 
	country NVARCHAR(100) NOT NULL, 
	permanent_address NVARCHAR(max) NULL, 
	bank_name NVARCHAR(150) NULL, 
	bank_account_no VARCHAR(30) NULL, 
	bank_ifsc VARCHAR(15) NULL, 
	bank_branch NVARCHAR(150) NULL, 
	date_of_joining DATETIME NULL, 
	designation NVARCHAR(150) NULL, 
	department_id INTEGER NULL, 
	employment_type VARCHAR(20) NOT NULL, 
	reporting_to_id INTEGER NULL, 
	ctc_annual NUMERIC(14, 2) NOT NULL, 
	basic_monthly NUMERIC(12, 2) NOT NULL, 
	hra_monthly NUMERIC(12, 2) NOT NULL, 
	special_allowance_monthly NUMERIC(12, 2) NOT NULL, 
	pf_applicable BIT NOT NULL, 
	emergency_contact_name NVARCHAR(200) NULL, 
	emergency_contact_phone NVARCHAR(30) NULL, 
	emergency_contact_relation NVARCHAR(50) NULL, 
	is_active BIT NOT NULL, 
	photo_path NVARCHAR(500) NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (employee_id), 
	FOREIGN KEY(user_id) REFERENCES users (id), 
	FOREIGN KEY(department_id) REFERENCES departments (id), 
	FOREIGN KEY(reporting_to_id) REFERENCES employees (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE UNIQUE INDEX uq_emp_user_id_notnull ON employees (user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_emp_pan_notnull ON employees (pan) WHERE pan IS NOT NULL;
CREATE INDEX ix_emp_active ON employees (is_active);
GO

CREATE TABLE inventory_items (
	id INTEGER NOT NULL IDENTITY, 
	item_code VARCHAR(40) NOT NULL, 
	name NVARCHAR(250) NOT NULL, 
	category NVARCHAR(80) NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	specification NVARCHAR(500) NULL, 
	unit VARCHAR(15) NOT NULL, 
	hsn_code VARCHAR(15) NULL, 
	reorder_level NUMERIC(14, 3) NOT NULL, 
	current_stock NUMERIC(18, 3) NOT NULL, 
	standard_cost NUMERIC(18, 2) NULL, 
	is_active BIT NOT NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (item_code), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_item_code ON inventory_items (item_code);
GO

CREATE TABLE login_history (
	id INTEGER NOT NULL IDENTITY, 
	user_id INTEGER NULL, 
	username VARCHAR(60) NOT NULL, 
	event VARCHAR(40) NOT NULL, 
	ip_address VARCHAR(64) NULL, 
	device_info NVARCHAR(300) NULL, 
	remarks NVARCHAR(300) NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_login_history_created_at ON login_history (created_at);
CREATE INDEX ix_login_history_user_id ON login_history (user_id);
GO

CREATE TABLE monthly_targets (
	id INTEGER NOT NULL IDENTITY, 
	financial_year VARCHAR(10) NOT NULL, 
	month INTEGER NOT NULL, 
	target_value NUMERIC(18, 2) NOT NULL, 
	notes NVARCHAR(500) NULL, 
	updated_by INTEGER NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_mt_fy_month UNIQUE (financial_year, month), 
	FOREIGN KEY(updated_by) REFERENCES users (id)
);
CREATE INDEX ix_mt_fy ON monthly_targets (financial_year);
GO

CREATE TABLE notifications (
	id INTEGER NOT NULL IDENTITY, 
	created_at DATETIME NOT NULL, 
	severity VARCHAR(10) NOT NULL, 
	module VARCHAR(30) NOT NULL, 
	event VARCHAR(40) NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	body NVARCHAR(max) NULL, 
	link_path NVARCHAR(500) NULL, 
	record_ref NVARCHAR(80) NULL, 
	target_user_id INTEGER NULL, 
	target_department VARCHAR(10) NULL, 
	actor_user_id INTEGER NULL, 
	is_read BIT NOT NULL, 
	read_at DATETIME NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(target_user_id) REFERENCES users (id), 
	FOREIGN KEY(actor_user_id) REFERENCES users (id)
);
CREATE INDEX ix_notif_user ON notifications (target_user_id);
CREATE INDEX ix_notif_unread ON notifications (target_user_id, is_read);
GO

CREATE TABLE qr_tokens (
	id INTEGER NOT NULL IDENTITY, 
	token VARCHAR(40) NOT NULL, 
	entity_type VARCHAR(20) NOT NULL, 
	entity_id INTEGER NOT NULL, 
	label NVARCHAR(250) NULL, 
	revoked BIT NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	last_scanned_at DATETIME NULL, 
	scan_count INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (token), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_qr_entity ON qr_tokens (entity_type, entity_id);
GO

CREATE TABLE system_settings (
	[key] VARCHAR(60) NOT NULL, 
	value NVARCHAR(1000) NOT NULL, 
	description NVARCHAR(300) NULL, 
	updated_at DATETIME NOT NULL, 
	updated_by INTEGER NULL, 
	PRIMARY KEY ([key]), 
	FOREIGN KEY(updated_by) REFERENCES users (id)
);
GO

CREATE TABLE user_sessions (
	id VARCHAR(40) NOT NULL, 
	user_id INTEGER NOT NULL, 
	created_at DATETIME NOT NULL, 
	last_activity_at DATETIME NOT NULL, 
	ip_address VARCHAR(64) NULL, 
	device_info NVARCHAR(300) NULL, 
	revoked BIT NOT NULL, 
	revoked_reason VARCHAR(40) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_user_sessions_user_id ON user_sessions (user_id);
GO

CREATE TABLE vendors (
	id INTEGER NOT NULL IDENTITY, 
	vendor_code VARCHAR(40) NOT NULL, 
	name NVARCHAR(200) NOT NULL, 
	category NVARCHAR(100) NULL, 
	gstin VARCHAR(15) NULL, 
	pan VARCHAR(10) NULL, 
	address NVARCHAR(max) NULL, 
	city NVARCHAR(80) NULL, 
	state NVARCHAR(80) NULL, 
	pincode VARCHAR(10) NULL, 
	contact_person NVARCHAR(120) NULL, 
	contact_email VARCHAR(120) NULL, 
	contact_phone VARCHAR(30) NULL, 
	payment_terms NVARCHAR(200) NULL, 
	rating NUMERIC(3, 1) NULL, 
	is_active BIT NOT NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (vendor_code), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_vendor_name ON vendors (name);
GO

CREATE TABLE appraisal_forms (
	id INTEGER NOT NULL IDENTITY, 
	cycle_id INTEGER NOT NULL, 
	employee_id INTEGER NOT NULL, 
	reporting_to_id INTEGER NULL, 
	status VARCHAR(20) NOT NULL, 
	self_highlights NVARCHAR(max) NULL, 
	self_challenges NVARCHAR(max) NULL, 
	self_development NVARCHAR(max) NULL, 
	self_submitted_at DATETIME NULL, 
	manager_strengths NVARCHAR(max) NULL, 
	manager_improvements NVARCHAR(max) NULL, 
	manager_recommendation VARCHAR(30) NULL, 
	manager_overall_rating NUMERIC(3, 1) NULL, 
	manager_submitted_at DATETIME NULL, 
	manager_submitted_by INTEGER NULL, 
	hr_comments NVARCHAR(max) NULL, 
	final_score NUMERIC(4, 2) NULL, 
	final_rating VARCHAR(20) NULL, 
	finalized_at DATETIME NULL, 
	finalized_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_appraisal_cycle_emp UNIQUE (cycle_id, employee_id), 
	FOREIGN KEY(cycle_id) REFERENCES appraisal_cycles (id), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(reporting_to_id) REFERENCES employees (id), 
	FOREIGN KEY(manager_submitted_by) REFERENCES users (id), 
	FOREIGN KEY(finalized_by) REFERENCES users (id)
);
CREATE INDEX ix_form_status ON appraisal_forms (status);
CREATE INDEX ix_form_employee ON appraisal_forms (employee_id);
GO

CREATE TABLE assets (
	id INTEGER NOT NULL IDENTITY, 
	asset_code VARCHAR(30) NOT NULL, 
	category VARCHAR(30) NOT NULL, 
	name NVARCHAR(200) NOT NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	serial_no NVARCHAR(120) NULL, 
	tag_no NVARCHAR(60) NULL, 
	specifications NVARCHAR(max) NULL, 
	purchase_date DATETIME NULL, 
	purchase_cost NUMERIC(14, 2) NOT NULL, 
	warranty_end DATETIME NULL, 
	vendor_id INTEGER NULL, 
	location NVARCHAR(150) NULL, 
	status VARCHAR(15) NOT NULL, 
	current_assignee_id INTEGER NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (asset_code), 
	FOREIGN KEY(vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(current_assignee_id) REFERENCES employees (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_asset_status ON assets (status);
CREATE INDEX ix_asset_category ON assets (category);
CREATE UNIQUE INDEX uq_asset_serial_no_notnull ON assets (serial_no) WHERE serial_no IS NOT NULL;
GO

CREATE TABLE attendance_days (
	id INTEGER NOT NULL IDENTITY, 
	employee_id INTEGER NOT NULL, 
	on_date DATETIME NOT NULL, 
	status VARCHAR(15) NOT NULL, 
	in_time VARCHAR(10) NULL, 
	out_time VARCHAR(10) NULL, 
	remarks NVARCHAR(250) NULL, 
	marked_by INTEGER NULL, 
	marked_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (employee_id, on_date), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(marked_by) REFERENCES users (id)
);
CREATE INDEX ix_attendance_days_employee_id ON attendance_days (employee_id);
GO

CREATE TABLE crm_leads (
	id INTEGER NOT NULL IDENTITY, 
	lead_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	company_name NVARCHAR(200) NOT NULL, 
	contact_person NVARCHAR(120) NULL, 
	designation NVARCHAR(100) NULL, 
	phone VARCHAR(30) NULL, 
	email VARCHAR(120) NULL, 
	city NVARCHAR(80) NULL, 
	state NVARCHAR(80) NULL, 
	industry NVARCHAR(100) NULL, 
	source NVARCHAR(80) NULL, 
	expected_value NUMERIC(18, 2) NULL, 
	expected_closure DATETIME NULL, 
	stage VARCHAR(20) NOT NULL, 
	notes NVARCHAR(max) NULL, 
	owner_id INTEGER NULL, 
	converted_customer_id INTEGER NULL, 
	converted_enquiry_id INTEGER NULL, 
	lost_reason NVARCHAR(500) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (lead_no), 
	FOREIGN KEY(owner_id) REFERENCES users (id), 
	FOREIGN KEY(converted_customer_id) REFERENCES customers (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_lead_stage ON crm_leads (stage);
CREATE INDEX ix_crm_leads_company_name ON crm_leads (company_name);
GO

CREATE TABLE employee_documents (
	id INTEGER NOT NULL IDENTITY, 
	employee_id INTEGER NOT NULL, 
	category VARCHAR(30) NOT NULL, 
	file_name NVARCHAR(300) NOT NULL, 
	stored_path NVARCHAR(500) NOT NULL, 
	mime_type VARCHAR(100) NULL, 
	size_bytes INTEGER NOT NULL, 
	sha256 VARCHAR(64) NULL, 
	uploaded_by INTEGER NULL, 
	uploaded_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(uploaded_by) REFERENCES users (id)
);
CREATE INDEX ix_employee_documents_employee_id ON employee_documents (employee_id);
GO

CREATE TABLE leave_applications (
	id INTEGER NOT NULL IDENTITY, 
	employee_id INTEGER NOT NULL, 
	leave_type_id INTEGER NOT NULL, 
	from_date DATETIME NOT NULL, 
	to_date DATETIME NOT NULL, 
	days NUMERIC(4, 1) NOT NULL, 
	reason NVARCHAR(max) NULL, 
	status VARCHAR(15) NOT NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	approver_remarks NVARCHAR(max) NULL, 
	applied_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(leave_type_id) REFERENCES leave_types (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id)
);
CREATE INDEX ix_leave_applications_employee_id ON leave_applications (employee_id);
CREATE INDEX ix_la_status ON leave_applications (status);
GO

CREATE TABLE leave_balances (
	id INTEGER NOT NULL IDENTITY, 
	employee_id INTEGER NOT NULL, 
	leave_type_id INTEGER NOT NULL, 
	year INTEGER NOT NULL, 
	opening NUMERIC(5, 1) NOT NULL, 
	used NUMERIC(5, 1) NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (employee_id, leave_type_id, year), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(leave_type_id) REFERENCES leave_types (id)
);
CREATE INDEX ix_leave_balances_employee_id ON leave_balances (employee_id);
GO

CREATE TABLE portal_users (
	id INTEGER NOT NULL IDENTITY, 
	customer_id INTEGER NOT NULL, 
	email VARCHAR(120) NOT NULL, 
	full_name NVARCHAR(150) NOT NULL, 
	phone VARCHAR(30) NULL, 
	designation NVARCHAR(100) NULL, 
	password_hash VARCHAR(100) NOT NULL, 
	is_active BIT NOT NULL, 
	last_login_at DATETIME NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	UNIQUE (email), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_portal_email ON portal_users (email);
GO

CREATE TABLE projects (
	id INTEGER NOT NULL IDENTITY, 
	project_code VARCHAR(40) NOT NULL, 
	name NVARCHAR(200) NOT NULL, 
	customer_id INTEGER NOT NULL, 
	location NVARCHAR(300) NULL, 
	status VARCHAR(30) NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (project_code), 
	FOREIGN KEY(customer_id) REFERENCES customers (id)
);
GO

CREATE TABLE salary_slips (
	id INTEGER NOT NULL IDENTITY, 
	employee_id INTEGER NOT NULL, 
	year INTEGER NOT NULL, 
	month INTEGER NOT NULL, 
	working_days NUMERIC(5, 1) NOT NULL, 
	present_days NUMERIC(5, 1) NOT NULL, 
	lop_days NUMERIC(5, 1) NOT NULL, 
	basic NUMERIC(12, 2) NOT NULL, 
	hra NUMERIC(12, 2) NOT NULL, 
	special_allowance NUMERIC(12, 2) NOT NULL, 
	other_earnings NUMERIC(12, 2) NOT NULL, 
	pf_deduction NUMERIC(12, 2) NOT NULL, 
	pt_deduction NUMERIC(12, 2) NOT NULL, 
	tax_deduction NUMERIC(12, 2) NOT NULL, 
	other_deductions NUMERIC(12, 2) NOT NULL, 
	gross NUMERIC(12, 2) NOT NULL, 
	deductions_total NUMERIC(12, 2) NOT NULL, 
	net_pay NUMERIC(12, 2) NOT NULL, 
	status VARCHAR(15) NOT NULL, 
	generated_by INTEGER NULL, 
	generated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (employee_id, year, month), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(generated_by) REFERENCES users (id)
);
CREATE INDEX ix_salary_slips_employee_id ON salary_slips (employee_id);
CREATE INDEX ix_slip_status ON salary_slips (status);
GO

CREATE TABLE appraisal_goals (
	id INTEGER NOT NULL IDENTITY, 
	form_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	description NVARCHAR(max) NULL, 
	weight NUMERIC(5, 2) NOT NULL, 
	self_score NUMERIC(3, 1) NULL, 
	self_comment NVARCHAR(max) NULL, 
	manager_score NUMERIC(3, 1) NULL, 
	manager_comment NVARCHAR(max) NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(form_id) REFERENCES appraisal_forms (id)
);
CREATE INDEX ix_goal_form ON appraisal_goals (form_id);
GO

CREATE TABLE asset_assignments (
	id INTEGER NOT NULL IDENTITY, 
	asset_id INTEGER NOT NULL, 
	employee_id INTEGER NOT NULL, 
	issue_date DATETIME NOT NULL, 
	expected_return_date DATETIME NULL, 
	return_date DATETIME NULL, 
	condition_on_issue VARCHAR(15) NOT NULL, 
	condition_on_return VARCHAR(15) NULL, 
	purpose NVARCHAR(300) NULL, 
	issue_notes NVARCHAR(max) NULL, 
	return_notes NVARCHAR(max) NULL, 
	issued_by INTEGER NULL, 
	returned_to INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(asset_id) REFERENCES assets (id), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(issued_by) REFERENCES users (id), 
	FOREIGN KEY(returned_to) REFERENCES users (id)
);
CREATE INDEX ix_assign_employee ON asset_assignments (employee_id);
CREATE INDEX ix_assign_asset ON asset_assignments (asset_id);
CREATE INDEX ix_assign_open ON asset_assignments (asset_id, return_date);
GO

CREATE TABLE asset_movements (
	id INTEGER NOT NULL IDENTITY, 
	asset_id INTEGER NOT NULL, 
	from_location NVARCHAR(200) NULL, 
	to_location NVARCHAR(200) NOT NULL, 
	moved_at DATETIME NOT NULL, 
	moved_by INTEGER NULL, 
	employee_id INTEGER NULL, 
	remarks NVARCHAR(max) NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(asset_id) REFERENCES assets (id), 
	FOREIGN KEY(moved_by) REFERENCES users (id), 
	FOREIGN KEY(employee_id) REFERENCES employees (id)
);
CREATE INDEX ix_movement_asset ON asset_movements (asset_id);
GO

CREATE TABLE crm_enquiries (
	id INTEGER NOT NULL IDENTITY, 
	enquiry_no VARCHAR(40) NOT NULL, 
	so_no VARCHAR(40) NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	enquiry_date DATETIME NOT NULL, 
	customer_id INTEGER NOT NULL, 
	lead_id INTEGER NULL, 
	project_name NVARCHAR(200) NOT NULL, 
	project_location NVARCHAR(300) NULL, 
	business_segment NVARCHAR(100) NULL, 
	rfq_reference NVARCHAR(100) NULL, 
	scope NVARCHAR(max) NULL, 
	expected_value NUMERIC(18, 2) NULL, 
	expected_closure DATETIME NULL, 
	priority VARCHAR(10) NOT NULL, 
	stage VARCHAR(20) NOT NULL, 
	owner_id INTEGER NULL, 
	next_action NVARCHAR(300) NULL, 
	next_action_date DATETIME NULL, 
	lost_reason NVARCHAR(500) NULL, 
	remarks NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (enquiry_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(lead_id) REFERENCES crm_leads (id), 
	FOREIGN KEY(owner_id) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_enq_stage ON crm_enquiries (stage);
CREATE UNIQUE INDEX uq_enq_so_no_notnull ON crm_enquiries (so_no) WHERE so_no IS NOT NULL;
CREATE INDEX ix_enq_customer ON crm_enquiries (customer_id);
GO

CREATE TABLE portal_sessions (
	id VARCHAR(40) NOT NULL, 
	portal_user_id INTEGER NOT NULL, 
	created_at DATETIME NOT NULL, 
	last_activity_at DATETIME NOT NULL, 
	ip_address VARCHAR(64) NULL, 
	revoked BIT NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(portal_user_id) REFERENCES portal_users (id)
);
CREATE INDEX ix_portal_sessions_portal_user_id ON portal_sessions (portal_user_id);
GO

CREATE TABLE sales_orders (
	id INTEGER NOT NULL IDENTITY, 
	order_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	order_date DATETIME NOT NULL, 
	customer_id INTEGER NOT NULL, 
	project_id INTEGER NULL, 
	project_name NVARCHAR(200) NOT NULL, 
	project_location NVARCHAR(300) NULL, 
	business_segment NVARCHAR(100) NULL, 
	customer_po_no NVARCHAR(80) NULL, 
	customer_po_date DATETIME NULL, 
	order_value NUMERIC(18, 2) NOT NULL, 
	gst_percent NUMERIC(5, 2) NOT NULL, 
	currency VARCHAR(5) NOT NULL, 
	delivery_date DATETIME NULL, 
	payment_terms NVARCHAR(max) NULL, 
	delivery_terms NVARCHAR(max) NULL, 
	warranty_terms NVARCHAR(max) NULL, 
	ld_terms NVARCHAR(max) NULL, 
	other_terms NVARCHAR(max) NULL, 
	technical_specs NVARCHAR(max) NULL, 
	priority VARCHAR(10) NOT NULL, 
	status VARCHAR(30) NOT NULL, 
	sales_owner_id INTEGER NULL, 
	project_manager_id INTEGER NULL, 
	folder_path NVARCHAR(400) NULL, 
	remarks NVARCHAR(max) NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	quotation_id INTEGER NULL, 
	enquiry_id INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (order_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id), 
	FOREIGN KEY(sales_owner_id) REFERENCES users (id), 
	FOREIGN KEY(project_manager_id) REFERENCES users (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_so_fy ON sales_orders (financial_year);
CREATE INDEX ix_sales_orders_customer_id ON sales_orders (customer_id);
CREATE INDEX ix_sales_orders_enquiry_id ON sales_orders (enquiry_id);
CREATE INDEX ix_so_status ON sales_orders (status);
CREATE INDEX ix_sales_orders_quotation_id ON sales_orders (quotation_id);
GO

CREATE TABLE amc_contracts (
	id INTEGER NOT NULL IDENTITY, 
	contract_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	customer_id INTEGER NOT NULL, 
	order_id INTEGER NULL, 
	title NVARCHAR(250) NOT NULL, 
	site_location NVARCHAR(300) NULL, 
	amc_type VARCHAR(20) NOT NULL, 
	start_date DATETIME NOT NULL, 
	end_date DATETIME NOT NULL, 
	visits_per_year INTEGER NOT NULL, 
	response_hours INTEGER NOT NULL, 
	contract_value NUMERIC(18, 2) NOT NULL, 
	scope NVARCHAR(max) NULL, 
	exclusions NVARCHAR(max) NULL, 
	status VARCHAR(15) NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (contract_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_amc_customer ON amc_contracts (customer_id);
GO

CREATE TABLE approval_history (
	id INTEGER NOT NULL IDENTITY, 
	entity_type VARCHAR(30) NOT NULL, 
	entity_id INTEGER NOT NULL, 
	order_id INTEGER NULL, 
	version_id INTEGER NULL, 
	action VARCHAR(30) NOT NULL, 
	action_by INTEGER NULL, 
	action_at DATETIME NOT NULL, 
	remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(action_by) REFERENCES users (id)
);
CREATE INDEX ix_approval_history_order_id ON approval_history (order_id);
CREATE INDEX ix_approval_history_entity_id ON approval_history (entity_id);
GO

CREATE TABLE commissioning_reports (
	id INTEGER NOT NULL IDENTITY, 
	report_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	order_id INTEGER NOT NULL, 
	customer_id INTEGER NOT NULL, 
	site_location NVARCHAR(300) NULL, 
	commissioning_date DATETIME NULL, 
	engineer_id INTEGER NULL, 
	customer_witness NVARCHAR(150) NULL, 
	status VARCHAR(20) NOT NULL, 
	outcome VARCHAR(20) NOT NULL, 
	snag_count INTEGER NOT NULL, 
	remarks NVARCHAR(max) NULL, 
	submitted_by INTEGER NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (report_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(engineer_id) REFERENCES users (id), 
	FOREIGN KEY(submitted_by) REFERENCES users (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id)
);
CREATE INDEX ix_comm_order ON commissioning_reports (order_id);
GO

CREATE TABLE crm_enquiry_items (
	id INTEGER NOT NULL IDENTITY, 
	enquiry_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	description NVARCHAR(500) NOT NULL, 
	panel_type VARCHAR(30) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(enquiry_id) REFERENCES crm_enquiries (id)
);
CREATE INDEX ix_crm_enquiry_items_enquiry_id ON crm_enquiry_items (enquiry_id);
GO

CREATE TABLE dispatch_notes (
	id INTEGER NOT NULL IDENTITY, 
	dn_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	dn_date DATETIME NOT NULL, 
	order_id INTEGER NOT NULL, 
	customer_id INTEGER NOT NULL, 
	gate_pass_no VARCHAR(40) NULL, 
	transporter NVARCHAR(150) NULL, 
	vehicle_no VARCHAR(30) NULL, 
	lr_no VARCHAR(40) NULL, 
	lr_date DATETIME NULL, 
	eway_bill_no VARCHAR(30) NULL, 
	dispatch_address NVARCHAR(max) NULL, 
	total_packages INTEGER NULL, 
	gross_weight_kg NUMERIC(14, 3) NULL, 
	status VARCHAR(20) NOT NULL, 
	delivered_at DATETIME NULL, 
	receiver_name NVARCHAR(120) NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (dn_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_dn_order ON dispatch_notes (order_id);
CREATE INDEX ix_dn_status ON dispatch_notes (status);
GO

CREATE TABLE documents (
	id INTEGER NOT NULL IDENTITY, 
	doc_no VARCHAR(40) NOT NULL, 
	order_id INTEGER NOT NULL, 
	category_code VARCHAR(20) NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	description NVARCHAR(1000) NULL, 
	current_revision INTEGER NOT NULL, 
	current_version_id INTEGER NULL, 
	status VARCHAR(30) NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (doc_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(category_code) REFERENCES document_categories (code), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_documents_order_id ON documents (order_id);
CREATE INDEX ix_doc_order_cat ON documents (order_id, category_code);
GO

CREATE TABLE expense_claims (
	id INTEGER NOT NULL IDENTITY, 
	claim_no VARCHAR(30) NOT NULL, 
	employee_id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	title NVARCHAR(200) NOT NULL, 
	category VARCHAR(25) NOT NULL, 
	order_id INTEGER NULL, 
	from_date DATETIME NULL, 
	to_date DATETIME NULL, 
	total_amount NUMERIC(14, 2) NOT NULL, 
	currency VARCHAR(5) NOT NULL, 
	status VARCHAR(15) NOT NULL, 
	notes NVARCHAR(max) NULL, 
	rejection_reason NVARCHAR(max) NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	reimbursed_by INTEGER NULL, 
	reimbursed_at DATETIME NULL, 
	reimbursement_ref NVARCHAR(100) NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (claim_no), 
	FOREIGN KEY(employee_id) REFERENCES employees (id), 
	FOREIGN KEY(user_id) REFERENCES users (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id), 
	FOREIGN KEY(reimbursed_by) REFERENCES users (id)
);
CREATE INDEX ix_claim_status ON expense_claims (status);
CREATE INDEX ix_claim_employee ON expense_claims (employee_id);
GO

CREATE TABLE meeting_minutes (
	id INTEGER NOT NULL IDENTITY, 
	mom_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	meeting_date DATETIME NOT NULL, 
	order_id INTEGER NULL, 
	customer_id INTEGER NULL, 
	mom_type VARCHAR(15) NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	venue NVARCHAR(200) NULL, 
	attendees NVARCHAR(max) NULL, 
	discussion NVARCHAR(max) NULL, 
	status VARCHAR(15) NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (mom_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_mom_order ON meeting_minutes (order_id);
GO

CREATE TABLE order_assignments (
	id INTEGER NOT NULL IDENTITY, 
	order_id INTEGER NOT NULL, 
	department_id INTEGER NOT NULL, 
	assigned_by INTEGER NULL, 
	assigned_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_order_dept UNIQUE (order_id, department_id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(department_id) REFERENCES departments (id), 
	FOREIGN KEY(assigned_by) REFERENCES users (id)
);
CREATE INDEX ix_order_assignments_order_id ON order_assignments (order_id);
GO

CREATE TABLE order_milestones (
	id INTEGER NOT NULL IDENTITY, 
	order_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	label NVARCHAR(100) NOT NULL, 
	target_date DATETIME NULL, 
	actual_date DATETIME NULL, 
	status VARCHAR(15) NOT NULL, 
	owner_dept_code VARCHAR(5) NULL, 
	notes NVARCHAR(500) NULL, 
	updated_by INTEGER NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(updated_by) REFERENCES users (id)
);
CREATE INDEX ix_milestone_order ON order_milestones (order_id);
GO

CREATE TABLE order_status_history (
	id INTEGER NOT NULL IDENTITY, 
	order_id INTEGER NOT NULL, 
	from_status VARCHAR(30) NULL, 
	to_status VARCHAR(30) NOT NULL, 
	changed_by INTEGER NULL, 
	changed_at DATETIME NOT NULL, 
	remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(changed_by) REFERENCES users (id)
);
CREATE INDEX ix_order_status_history_order_id ON order_status_history (order_id);
GO

CREATE TABLE quotations (
	id INTEGER NOT NULL IDENTITY, 
	quotation_no VARCHAR(50) NOT NULL, 
	base_no VARCHAR(40) NOT NULL, 
	revision INTEGER NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	quotation_date DATETIME NOT NULL, 
	valid_until DATETIME NULL, 
	enquiry_id INTEGER NULL, 
	customer_id INTEGER NOT NULL, 
	project_name NVARCHAR(200) NOT NULL, 
	project_location NVARCHAR(300) NULL, 
	business_segment NVARCHAR(100) NULL, 
	currency VARCHAR(5) NOT NULL, 
	overhead_percent NUMERIC(6, 2) NOT NULL, 
	margin_percent NUMERIC(6, 2) NOT NULL, 
	discount_percent NUMERIC(6, 2) NOT NULL, 
	freight_amount NUMERIC(18, 2) NOT NULL, 
	gst_percent NUMERIC(5, 2) NOT NULL, 
	base_cost NUMERIC(18, 2) NOT NULL, 
	list_price NUMERIC(18, 2) NOT NULL, 
	discount_amount NUMERIC(18, 2) NOT NULL, 
	net_price NUMERIC(18, 2) NOT NULL, 
	tax_amount NUMERIC(18, 2) NOT NULL, 
	grand_total NUMERIC(18, 2) NOT NULL, 
	payment_terms NVARCHAR(max) NULL, 
	delivery_terms NVARCHAR(max) NULL, 
	warranty_terms NVARCHAR(max) NULL, 
	validity_terms NVARCHAR(max) NULL, 
	scope_of_supply NVARCHAR(max) NULL, 
	exclusions NVARCHAR(max) NULL, 
	remarks NVARCHAR(max) NULL, 
	status VARCHAR(20) NOT NULL, 
	required_approval VARCHAR(10) NOT NULL, 
	submitted_by INTEGER NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	sales_owner_id INTEGER NULL, 
	converted_order_id INTEGER NULL, 
	previous_revision_id INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (quotation_no), 
	FOREIGN KEY(enquiry_id) REFERENCES crm_enquiries (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(submitted_by) REFERENCES users (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id), 
	FOREIGN KEY(sales_owner_id) REFERENCES users (id), 
	FOREIGN KEY(converted_order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_quotations_enquiry_id ON quotations (enquiry_id);
CREATE INDEX ix_qtn_status ON quotations (status);
CREATE INDEX ix_qtn_fy ON quotations (financial_year);
GO

CREATE TABLE sales_order_items (
	id INTEGER NOT NULL IDENTITY, 
	order_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	description NVARCHAR(500) NOT NULL, 
	panel_type VARCHAR(30) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_price NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	hsn_code VARCHAR(15) NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id)
);
CREATE INDEX ix_sales_order_items_order_id ON sales_order_items (order_id);
GO

CREATE TABLE site_tasks (
	id INTEGER NOT NULL IDENTITY, 
	order_id INTEGER NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	category VARCHAR(25) NOT NULL, 
	assigned_to INTEGER NULL, 
	plan_date DATETIME NULL, 
	actual_date DATETIME NULL, 
	status VARCHAR(15) NOT NULL, 
	priority VARCHAR(10) NOT NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(assigned_to) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_st_status ON site_tasks (status);
CREATE INDEX ix_st_order ON site_tasks (order_id);
GO

CREATE TABLE timesheets (
	id INTEGER NOT NULL IDENTITY, 
	user_id INTEGER NOT NULL, 
	work_date DATETIME NOT NULL, 
	order_id INTEGER NULL, 
	activity VARCHAR(30) NOT NULL, 
	hours NUMERIC(5, 2) NOT NULL, 
	description NVARCHAR(500) NULL, 
	status VARCHAR(15) NOT NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id)
);
CREATE INDEX ix_ts_user_date ON timesheets (user_id, work_date);
GO

CREATE TABLE warranty_certificates (
	id INTEGER NOT NULL IDENTITY, 
	cert_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	order_id INTEGER NOT NULL, 
	customer_id INTEGER NOT NULL, 
	coverage NVARCHAR(500) NULL, 
	start_basis VARCHAR(20) NOT NULL, 
	starts_on DATETIME NOT NULL, 
	ends_on DATETIME NOT NULL, 
	serial_numbers NVARCHAR(max) NULL, 
	terms NVARCHAR(max) NULL, 
	status VARCHAR(15) NOT NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (cert_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_warr_order ON warranty_certificates (order_id);
GO

CREATE TABLE amc_visits (
	id INTEGER NOT NULL IDENTITY, 
	amc_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	scheduled_date DATETIME NOT NULL, 
	actual_date DATETIME NULL, 
	engineer_id INTEGER NULL, 
	status VARCHAR(15) NOT NULL, 
	findings NVARCHAR(max) NULL, 
	report_no VARCHAR(40) NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(amc_id) REFERENCES amc_contracts (id), 
	FOREIGN KEY(engineer_id) REFERENCES users (id)
);
CREATE INDEX ix_amc_visits_amc_id ON amc_visits (amc_id);
GO

CREATE TABLE boqs (
	id INTEGER NOT NULL IDENTITY, 
	boq_no VARCHAR(50) NOT NULL, 
	base_no VARCHAR(40) NOT NULL, 
	revision INTEGER NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	boq_date DATETIME NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	customer_id INTEGER NULL, 
	enquiry_id INTEGER NULL, 
	quotation_id INTEGER NULL, 
	order_id INTEGER NULL, 
	project_name NVARCHAR(200) NULL, 
	notes NVARCHAR(max) NULL, 
	status VARCHAR(20) NOT NULL, 
	previous_revision_id INTEGER NULL, 
	submitted_by INTEGER NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (boq_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(enquiry_id) REFERENCES crm_enquiries (id), 
	FOREIGN KEY(quotation_id) REFERENCES quotations (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(submitted_by) REFERENCES users (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_boqs_quotation_id ON boqs (quotation_id);
CREATE INDEX ix_boqs_order_id ON boqs (order_id);
CREATE INDEX ix_boq_status ON boqs (status);
CREATE INDEX ix_boqs_customer_id ON boqs (customer_id);
CREATE INDEX ix_boqs_enquiry_id ON boqs (enquiry_id);
GO

CREATE TABLE customer_invoices (
	id INTEGER NOT NULL IDENTITY, 
	invoice_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	invoice_date DATETIME NOT NULL, 
	due_date DATETIME NULL, 
	customer_id INTEGER NOT NULL, 
	order_id INTEGER NULL, 
	dn_id INTEGER NULL, 
	invoice_type VARCHAR(20) NOT NULL, 
	subtotal NUMERIC(18, 2) NOT NULL, 
	gst_percent NUMERIC(5, 2) NOT NULL, 
	tax_amount NUMERIC(18, 2) NOT NULL, 
	grand_total NUMERIC(18, 2) NOT NULL, 
	received_amount NUMERIC(18, 2) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	narration NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (invoice_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(dn_id) REFERENCES dispatch_notes (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_cinv_status ON customer_invoices (status);
CREATE INDEX ix_cinv_order ON customer_invoices (order_id);
GO

CREATE TABLE dispatch_items (
	id INTEGER NOT NULL IDENTITY, 
	dn_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	description NVARCHAR(500) NOT NULL, 
	panel_type VARCHAR(30) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	serial_no NVARCHAR(100) NULL, 
	package_no NVARCHAR(50) NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(dn_id) REFERENCES dispatch_notes (id)
);
CREATE INDEX ix_dispatch_items_dn_id ON dispatch_items (dn_id);
GO

CREATE TABLE document_versions (
	id INTEGER NOT NULL IDENTITY, 
	document_id INTEGER NOT NULL, 
	revision INTEGER NOT NULL, 
	original_filename NVARCHAR(260) NOT NULL, 
	relative_path NVARCHAR(500) NOT NULL, 
	file_size BIGINT NOT NULL, 
	mime_type VARCHAR(120) NULL, 
	sha256 VARCHAR(64) NOT NULL, 
	change_note NVARCHAR(500) NULL, 
	status VARCHAR(30) NOT NULL, 
	uploaded_by INTEGER NULL, 
	uploaded_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_doc_rev UNIQUE (document_id, revision), 
	FOREIGN KEY(document_id) REFERENCES documents (id), 
	FOREIGN KEY(uploaded_by) REFERENCES users (id)
);
CREATE INDEX ix_document_versions_document_id ON document_versions (document_id);
GO

CREATE TABLE expense_claim_items (
	id INTEGER NOT NULL IDENTITY, 
	claim_id INTEGER NOT NULL, 
	expense_date DATETIME NOT NULL, 
	category VARCHAR(25) NOT NULL, 
	description NVARCHAR(300) NOT NULL, 
	amount NUMERIC(14, 2) NOT NULL, 
	merchant NVARCHAR(200) NULL, 
	receipt_file_name NVARCHAR(300) NULL, 
	receipt_stored_path NVARCHAR(500) NULL, 
	receipt_mime VARCHAR(100) NULL, 
	receipt_size INTEGER NOT NULL, 
	receipt_sha256 VARCHAR(64) NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(claim_id) REFERENCES expense_claims (id)
);
CREATE INDEX ix_item_claim ON expense_claim_items (claim_id);
GO

CREATE TABLE mom_actions (
	id INTEGER NOT NULL IDENTITY, 
	mom_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	action NVARCHAR(500) NOT NULL, 
	owner_id INTEGER NULL, 
	owner_name NVARCHAR(120) NULL, 
	due_date DATETIME NULL, 
	status VARCHAR(15) NOT NULL, 
	closure_remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(mom_id) REFERENCES meeting_minutes (id), 
	FOREIGN KEY(owner_id) REFERENCES users (id)
);
CREATE INDEX ix_mom_actions_mom_id ON mom_actions (mom_id);
GO

CREATE TABLE production_jobs (
	id INTEGER NOT NULL IDENTITY, 
	job_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	order_id INTEGER NOT NULL, 
	order_item_id INTEGER NULL, 
	title NVARCHAR(250) NOT NULL, 
	panel_type VARCHAR(30) NULL, 
	planned_quantity NUMERIC(14, 3) NOT NULL, 
	completed_quantity NUMERIC(14, 3) NOT NULL, 
	plan_start DATETIME NULL, 
	plan_finish DATETIME NULL, 
	actual_start DATETIME NULL, 
	actual_finish DATETIME NULL, 
	status VARCHAR(20) NOT NULL, 
	priority VARCHAR(10) NOT NULL, 
	owner_id INTEGER NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (job_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(order_item_id) REFERENCES sales_order_items (id), 
	FOREIGN KEY(owner_id) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_job_status ON production_jobs (status);
CREATE INDEX ix_job_order ON production_jobs (order_id);
GO

CREATE TABLE quotation_approval_history (
	id INTEGER NOT NULL IDENTITY, 
	quotation_id INTEGER NOT NULL, 
	action VARCHAR(30) NOT NULL, 
	action_by INTEGER NULL, 
	action_at DATETIME NOT NULL, 
	remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(quotation_id) REFERENCES quotations (id), 
	FOREIGN KEY(action_by) REFERENCES users (id)
);
CREATE INDEX ix_quotation_approval_history_quotation_id ON quotation_approval_history (quotation_id);
GO

CREATE TABLE quotation_costing_lines (
	id INTEGER NOT NULL IDENTITY, 
	quotation_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	item_line_no INTEGER NULL, 
	category VARCHAR(30) NOT NULL, 
	description NVARCHAR(400) NOT NULL, 
	make NVARCHAR(100) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_cost NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(quotation_id) REFERENCES quotations (id)
);
CREATE INDEX ix_quotation_costing_lines_quotation_id ON quotation_costing_lines (quotation_id);
GO

CREATE TABLE quotation_items (
	id INTEGER NOT NULL IDENTITY, 
	quotation_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	description NVARCHAR(500) NOT NULL, 
	panel_type VARCHAR(30) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_cost NUMERIC(18, 2) NOT NULL, 
	unit_price NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	hsn_code VARCHAR(15) NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(quotation_id) REFERENCES quotations (id)
);
CREATE INDEX ix_quotation_items_quotation_id ON quotation_items (quotation_id);
GO

CREATE TABLE service_tickets (
	id INTEGER NOT NULL IDENTITY, 
	ticket_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	raised_date DATETIME NOT NULL, 
	customer_id INTEGER NOT NULL, 
	order_id INTEGER NULL, 
	amc_id INTEGER NULL, 
	source VARCHAR(15) NOT NULL, 
	category VARCHAR(20) NOT NULL, 
	priority VARCHAR(10) NOT NULL, 
	subject NVARCHAR(250) NOT NULL, 
	description NVARCHAR(max) NULL, 
	site_location NVARCHAR(300) NULL, 
	contact_name NVARCHAR(120) NULL, 
	contact_phone VARCHAR(30) NULL, 
	sla_response_hours INTEGER NOT NULL, 
	sla_closure_hours INTEGER NOT NULL, 
	assigned_to INTEGER NULL, 
	status VARCHAR(15) NOT NULL, 
	resolution NVARCHAR(max) NULL, 
	resolved_at DATETIME NULL, 
	closed_at DATETIME NULL, 
	portal_user_id INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (ticket_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(amc_id) REFERENCES amc_contracts (id), 
	FOREIGN KEY(assigned_to) REFERENCES users (id), 
	FOREIGN KEY(portal_user_id) REFERENCES portal_users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_tkt_status ON service_tickets (status);
CREATE INDEX ix_tkt_order ON service_tickets (order_id);
CREATE INDEX ix_tkt_customer ON service_tickets (customer_id);
GO

CREATE TABLE bill_of_materials (
	id INTEGER NOT NULL IDENTITY, 
	bom_no VARCHAR(50) NOT NULL, 
	base_no VARCHAR(40) NOT NULL, 
	revision INTEGER NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	bom_date DATETIME NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	quotation_id INTEGER NULL, 
	boq_id INTEGER NULL, 
	order_id INTEGER NULL, 
	customer_id INTEGER NULL, 
	project_name NVARCHAR(200) NULL, 
	total_cost NUMERIC(18, 2) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	notes NVARCHAR(max) NULL, 
	snapshot_quotation_total NUMERIC(18, 2) NULL, 
	snapshot_cost_total NUMERIC(18, 2) NULL, 
	snapshot_margin NUMERIC(18, 2) NULL, 
	snapshot_margin_pct NUMERIC(6, 2) NULL, 
	snapshot_quotation_revision INTEGER NULL, 
	frozen_at DATETIME NULL, 
	frozen_by INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (bom_no), 
	FOREIGN KEY(quotation_id) REFERENCES quotations (id), 
	FOREIGN KEY(boq_id) REFERENCES boqs (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(frozen_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_bill_of_materials_boq_id ON bill_of_materials (boq_id);
CREATE INDEX ix_bom_status ON bill_of_materials (status);
CREATE INDEX ix_bill_of_materials_quotation_id ON bill_of_materials (quotation_id);
CREATE INDEX ix_bill_of_materials_order_id ON bill_of_materials (order_id);
GO

CREATE TABLE boq_approval_history (
	id INTEGER NOT NULL IDENTITY, 
	boq_id INTEGER NOT NULL, 
	action VARCHAR(30) NOT NULL, 
	action_by INTEGER NULL, 
	action_at DATETIME NOT NULL, 
	remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(boq_id) REFERENCES boqs (id), 
	FOREIGN KEY(action_by) REFERENCES users (id)
);
CREATE INDEX ix_boq_approval_history_boq_id ON boq_approval_history (boq_id);
GO

CREATE TABLE boq_items (
	id INTEGER NOT NULL IDENTITY, 
	boq_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	item_code VARCHAR(40) NULL, 
	description NVARCHAR(500) NOT NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	specification NVARCHAR(500) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(boq_id) REFERENCES boqs (id)
);
CREATE INDEX ix_boq_items_boq_id ON boq_items (boq_id);
GO

CREATE TABLE customer_invoice_items (
	id INTEGER NOT NULL IDENTITY, 
	invoice_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	description NVARCHAR(500) NOT NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_price NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	hsn_code VARCHAR(15) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(invoice_id) REFERENCES customer_invoices (id)
);
CREATE INDEX ix_customer_invoice_items_invoice_id ON customer_invoice_items (invoice_id);
GO

CREATE TABLE customer_receipts (
	id INTEGER NOT NULL IDENTITY, 
	receipt_no VARCHAR(40) NOT NULL, 
	receipt_date DATETIME NOT NULL, 
	customer_id INTEGER NOT NULL, 
	invoice_id INTEGER NULL, 
	mode VARCHAR(20) NOT NULL, 
	reference NVARCHAR(100) NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	notes NVARCHAR(500) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (receipt_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(invoice_id) REFERENCES customer_invoices (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_crec_customer ON customer_receipts (customer_id);
GO

CREATE TABLE drawings (
	id INTEGER NOT NULL IDENTITY, 
	drawing_no VARCHAR(50) NOT NULL, 
	base_no VARCHAR(40) NOT NULL, 
	revision INTEGER NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	drawing_type VARCHAR(20) NOT NULL, 
	customer_id INTEGER NULL, 
	boq_id INTEGER NULL, 
	order_id INTEGER NULL, 
	project_name NVARCHAR(200) NULL, 
	description NVARCHAR(max) NULL, 
	file_path VARCHAR(500) NULL, 
	original_filename NVARCHAR(260) NULL, 
	file_size INTEGER NULL, 
	sha256_hash VARCHAR(64) NULL, 
	mime_type VARCHAR(100) NULL, 
	status VARCHAR(25) NOT NULL, 
	submitted_by INTEGER NULL, 
	submitted_at DATETIME NULL, 
	internal_approved_by INTEGER NULL, 
	internal_approved_at DATETIME NULL, 
	sent_to_customer_by INTEGER NULL, 
	sent_to_customer_at DATETIME NULL, 
	customer_decision VARCHAR(20) NULL, 
	customer_decision_at DATETIME NULL, 
	customer_remarks NVARCHAR(max) NULL, 
	recorded_by INTEGER NULL, 
	previous_revision_id INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (drawing_no), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(boq_id) REFERENCES boqs (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(submitted_by) REFERENCES users (id), 
	FOREIGN KEY(internal_approved_by) REFERENCES users (id), 
	FOREIGN KEY(sent_to_customer_by) REFERENCES users (id), 
	FOREIGN KEY(recorded_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_drawings_customer_id ON drawings (customer_id);
CREATE INDEX ix_drawings_order_id ON drawings (order_id);
CREATE INDEX ix_drawing_status ON drawings (status);
CREATE INDEX ix_drawings_boq_id ON drawings (boq_id);
GO

CREATE TABLE production_stages (
	id INTEGER NOT NULL IDENTITY, 
	job_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	label NVARCHAR(100) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	actual_start DATETIME NULL, 
	actual_finish DATETIME NULL, 
	remarks NVARCHAR(500) NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(job_id) REFERENCES production_jobs (id)
);
CREATE INDEX ix_production_stages_job_id ON production_stages (job_id);
GO

CREATE TABLE qa_reports (
	id INTEGER NOT NULL IDENTITY, 
	report_no VARCHAR(40) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	report_type VARCHAR(20) NOT NULL, 
	order_id INTEGER NOT NULL, 
	job_id INTEGER NULL, 
	title NVARCHAR(250) NOT NULL, 
	test_date DATETIME NULL, 
	customer_witness NVARCHAR(150) NULL, 
	result VARCHAR(20) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	severity VARCHAR(10) NULL, 
	corrective_action NVARCHAR(max) NULL, 
	closed_at DATETIME NULL, 
	notes NVARCHAR(max) NULL, 
	submitted_by INTEGER NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (report_no), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(job_id) REFERENCES production_jobs (id), 
	FOREIGN KEY(submitted_by) REFERENCES users (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_qa_order ON qa_reports (order_id);
GO

CREATE TABLE rfqs (
	id INTEGER NOT NULL IDENTITY, 
	rfq_no VARCHAR(50) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	rfq_date DATETIME NOT NULL, 
	title NVARCHAR(250) NOT NULL, 
	boq_id INTEGER NULL, 
	order_id INTEGER NULL, 
	customer_id INTEGER NULL, 
	project_name NVARCHAR(200) NULL, 
	due_date DATETIME NULL, 
	delivery_location NVARCHAR(300) NULL, 
	notes NVARCHAR(max) NULL, 
	status VARCHAR(20) NOT NULL, 
	awarded_vendor_id INTEGER NULL, 
	awarded_quote_id INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (rfq_no), 
	FOREIGN KEY(boq_id) REFERENCES boqs (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(awarded_vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_rfq_status ON rfqs (status);
CREATE INDEX ix_rfqs_boq_id ON rfqs (boq_id);
CREATE INDEX ix_rfqs_order_id ON rfqs (order_id);
GO

CREATE TABLE service_ticket_updates (
	id INTEGER NOT NULL IDENTITY, 
	ticket_id INTEGER NOT NULL, 
	update_type VARCHAR(20) NOT NULL, 
	message NVARCHAR(max) NOT NULL, 
	actor_user_id INTEGER NULL, 
	actor_portal_user_id INTEGER NULL, 
	actor_name NVARCHAR(120) NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(ticket_id) REFERENCES service_tickets (id), 
	FOREIGN KEY(actor_user_id) REFERENCES users (id), 
	FOREIGN KEY(actor_portal_user_id) REFERENCES portal_users (id)
);
CREATE INDEX ix_service_ticket_updates_ticket_id ON service_ticket_updates (ticket_id);
GO

CREATE TABLE bom_items (
	id INTEGER NOT NULL IDENTITY, 
	bom_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	part_no VARCHAR(60) NULL, 
	description NVARCHAR(500) NOT NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	specification NVARCHAR(500) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_cost NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	quotation_item_id INTEGER NULL, 
	boq_item_id INTEGER NULL, 
	preferred_vendor_id INTEGER NULL, 
	remarks NVARCHAR(300) NULL, 
	source_rfq_id INTEGER NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(bom_id) REFERENCES bill_of_materials (id), 
	FOREIGN KEY(quotation_item_id) REFERENCES quotation_items (id), 
	FOREIGN KEY(boq_item_id) REFERENCES boq_items (id), 
	FOREIGN KEY(preferred_vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(source_rfq_id) REFERENCES rfqs (id)
);
CREATE INDEX ix_bom_items_bom_id ON bom_items (bom_id);
GO

CREATE TABLE drawing_history (
	id INTEGER NOT NULL IDENTITY, 
	drawing_id INTEGER NOT NULL, 
	action VARCHAR(30) NOT NULL, 
	action_by INTEGER NULL, 
	action_at DATETIME NOT NULL, 
	remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(drawing_id) REFERENCES drawings (id), 
	FOREIGN KEY(action_by) REFERENCES users (id)
);
CREATE INDEX ix_drawing_history_drawing_id ON drawing_history (drawing_id);
GO

CREATE TABLE qa_checkpoints (
	id INTEGER NOT NULL IDENTITY, 
	report_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	parameter NVARCHAR(250) NOT NULL, 
	expected NVARCHAR(150) NULL, 
	measured NVARCHAR(150) NULL, 
	result VARCHAR(10) NOT NULL, 
	remarks NVARCHAR(500) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(report_id) REFERENCES qa_reports (id)
);
CREATE INDEX ix_qa_checkpoints_report_id ON qa_checkpoints (report_id);
GO

CREATE TABLE rfq_items (
	id INTEGER NOT NULL IDENTITY, 
	rfq_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	item_code VARCHAR(40) NULL, 
	description NVARCHAR(500) NOT NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	specification NVARCHAR(500) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(rfq_id) REFERENCES rfqs (id)
);
CREATE INDEX ix_rfq_items_rfq_id ON rfq_items (rfq_id);
GO

CREATE TABLE rfq_vendors (
	id INTEGER NOT NULL IDENTITY, 
	rfq_id INTEGER NOT NULL, 
	vendor_id INTEGER NOT NULL, 
	invited_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (rfq_id, vendor_id), 
	FOREIGN KEY(rfq_id) REFERENCES rfqs (id), 
	FOREIGN KEY(vendor_id) REFERENCES vendors (id)
);
CREATE INDEX ix_rfq_vendors_rfq_id ON rfq_vendors (rfq_id);
GO

CREATE TABLE service_ticket_attachments (
	id INTEGER NOT NULL IDENTITY, 
	ticket_id INTEGER NOT NULL, 
	update_id INTEGER NULL, 
	stored_path NVARCHAR(500) NOT NULL, 
	original_name NVARCHAR(250) NOT NULL, 
	mime_type VARCHAR(80) NOT NULL, 
	size_bytes INTEGER NOT NULL, 
	sha256 VARCHAR(64) NULL, 
	source VARCHAR(20) NOT NULL, 
	uploader_user_id INTEGER NULL, 
	uploader_portal_id INTEGER NULL, 
	uploader_name NVARCHAR(120) NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(ticket_id) REFERENCES service_tickets (id), 
	FOREIGN KEY(update_id) REFERENCES service_ticket_updates (id), 
	FOREIGN KEY(uploader_user_id) REFERENCES users (id), 
	FOREIGN KEY(uploader_portal_id) REFERENCES portal_users (id)
);
CREATE INDEX ix_attach_ticket ON service_ticket_attachments (ticket_id);
CREATE INDEX ix_attach_update ON service_ticket_attachments (update_id);
GO

CREATE TABLE vendor_quotes (
	id INTEGER NOT NULL IDENTITY, 
	rfq_id INTEGER NOT NULL, 
	vendor_id INTEGER NOT NULL, 
	quote_ref VARCHAR(60) NULL, 
	quote_date DATETIME NULL, 
	validity_days INTEGER NULL, 
	payment_terms NVARCHAR(200) NULL, 
	delivery_days INTEGER NULL, 
	freight_amount NUMERIC(18, 2) NOT NULL, 
	gst_percent NUMERIC(5, 2) NOT NULL, 
	discount_percent NUMERIC(5, 2) NOT NULL, 
	subtotal NUMERIC(18, 2) NOT NULL, 
	discount_amount NUMERIC(18, 2) NOT NULL, 
	net_amount NUMERIC(18, 2) NOT NULL, 
	tax_amount NUMERIC(18, 2) NOT NULL, 
	grand_total NUMERIC(18, 2) NOT NULL, 
	remarks NVARCHAR(max) NULL, 
	is_awarded BIT NOT NULL, 
	received_at DATETIME NOT NULL, 
	captured_by INTEGER NULL, 
	PRIMARY KEY (id), 
	UNIQUE (rfq_id, vendor_id), 
	FOREIGN KEY(rfq_id) REFERENCES rfqs (id), 
	FOREIGN KEY(vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(captured_by) REFERENCES users (id)
);
CREATE INDEX ix_vendor_quotes_rfq_id ON vendor_quotes (rfq_id);
GO

CREATE TABLE purchase_orders (
	id INTEGER NOT NULL IDENTITY, 
	po_no VARCHAR(50) NOT NULL, 
	financial_year VARCHAR(10) NOT NULL, 
	po_date DATETIME NOT NULL, 
	vendor_id INTEGER NOT NULL, 
	rfq_id INTEGER NULL, 
	quote_id INTEGER NULL, 
	order_id INTEGER NULL, 
	boq_id INTEGER NULL, 
	title NVARCHAR(250) NOT NULL, 
	delivery_location NVARCHAR(300) NULL, 
	delivery_date DATETIME NULL, 
	payment_terms NVARCHAR(200) NULL, 
	gst_percent NUMERIC(5, 2) NOT NULL, 
	currency VARCHAR(5) NOT NULL, 
	freight_amount NUMERIC(18, 2) NOT NULL, 
	subtotal NUMERIC(18, 2) NOT NULL, 
	tax_amount NUMERIC(18, 2) NOT NULL, 
	grand_total NUMERIC(18, 2) NOT NULL, 
	terms_notes NVARCHAR(max) NULL, 
	status VARCHAR(20) NOT NULL, 
	submitted_by INTEGER NULL, 
	submitted_at DATETIME NULL, 
	approved_by INTEGER NULL, 
	approved_at DATETIME NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (po_no), 
	FOREIGN KEY(vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(rfq_id) REFERENCES rfqs (id), 
	FOREIGN KEY(quote_id) REFERENCES vendor_quotes (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(boq_id) REFERENCES boqs (id), 
	FOREIGN KEY(submitted_by) REFERENCES users (id), 
	FOREIGN KEY(approved_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_po_status ON purchase_orders (status);
GO

CREATE TABLE vendor_quote_items (
	id INTEGER NOT NULL IDENTITY, 
	quote_id INTEGER NOT NULL, 
	rfq_item_id INTEGER NULL, 
	line_no INTEGER NOT NULL, 
	description NVARCHAR(500) NOT NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_price NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	lead_time_days INTEGER NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(quote_id) REFERENCES vendor_quotes (id), 
	FOREIGN KEY(rfq_item_id) REFERENCES rfq_items (id)
);
CREATE INDEX ix_vendor_quote_items_quote_id ON vendor_quote_items (quote_id);
GO

CREATE TABLE purchase_order_items (
	id INTEGER NOT NULL IDENTITY, 
	po_id INTEGER NOT NULL, 
	line_no INTEGER NOT NULL, 
	item_code VARCHAR(40) NULL, 
	description NVARCHAR(500) NOT NULL, 
	make NVARCHAR(100) NULL, 
	model NVARCHAR(100) NULL, 
	quantity NUMERIC(14, 3) NOT NULL, 
	unit VARCHAR(15) NOT NULL, 
	unit_price NUMERIC(18, 2) NOT NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	hsn_code VARCHAR(15) NULL, 
	remarks NVARCHAR(300) NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(po_id) REFERENCES purchase_orders (id)
);
CREATE INDEX ix_purchase_order_items_po_id ON purchase_order_items (po_id);
GO

CREATE TABLE stock_movements (
	id INTEGER NOT NULL IDENTITY, 
	movement_no VARCHAR(40) NOT NULL, 
	item_id INTEGER NOT NULL, 
	bin_id INTEGER NULL, 
	movement_type VARCHAR(15) NOT NULL, 
	quantity NUMERIC(18, 3) NOT NULL, 
	unit_cost NUMERIC(18, 2) NULL, 
	order_id INTEGER NULL, 
	po_id INTEGER NULL, 
	job_card_id INTEGER NULL, 
	reference NVARCHAR(100) NULL, 
	remarks NVARCHAR(500) NULL, 
	moved_by INTEGER NULL, 
	moved_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (movement_no), 
	FOREIGN KEY(item_id) REFERENCES inventory_items (id), 
	FOREIGN KEY(bin_id) REFERENCES store_bins (id), 
	FOREIGN KEY(order_id) REFERENCES sales_orders (id), 
	FOREIGN KEY(po_id) REFERENCES purchase_orders (id), 
	FOREIGN KEY(job_card_id) REFERENCES production_jobs (id), 
	FOREIGN KEY(moved_by) REFERENCES users (id)
);
CREATE INDEX ix_mv_item_date ON stock_movements (item_id, moved_at);
CREATE INDEX ix_mv_order ON stock_movements (order_id);
GO

CREATE TABLE vendor_bills (
	id INTEGER NOT NULL IDENTITY, 
	bill_no VARCHAR(50) NOT NULL, 
	vendor_ref_no VARCHAR(60) NULL, 
	bill_date DATETIME NOT NULL, 
	due_date DATETIME NULL, 
	vendor_id INTEGER NOT NULL, 
	po_id INTEGER NULL, 
	subtotal NUMERIC(18, 2) NOT NULL, 
	gst_percent NUMERIC(5, 2) NOT NULL, 
	tax_amount NUMERIC(18, 2) NOT NULL, 
	grand_total NUMERIC(18, 2) NOT NULL, 
	paid_amount NUMERIC(18, 2) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (bill_no), 
	FOREIGN KEY(vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(po_id) REFERENCES purchase_orders (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_vbill_status ON vendor_bills (status);
GO

CREATE TABLE item_serial_numbers (
	id INTEGER NOT NULL IDENTITY, 
	item_id INTEGER NOT NULL, 
	serial_no NVARCHAR(120) NULL, 
	status VARCHAR(20) NOT NULL, 
	supplier_id INTEGER NULL, 
	purchase_order_id INTEGER NULL, 
	purchase_order_item_id INTEGER NULL, 
	grn_reference NVARCHAR(60) NULL, 
	received_date DATETIME NULL, 
	received_by INTEGER NULL, 
	customer_id INTEGER NULL, 
	customer_invoice_id INTEGER NULL, 
	dispatch_note_id INTEGER NULL, 
	project_id INTEGER NULL, 
	issued_date DATETIME NULL, 
	issued_by INTEGER NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(item_id) REFERENCES inventory_items (id), 
	FOREIGN KEY(supplier_id) REFERENCES vendors (id), 
	FOREIGN KEY(purchase_order_id) REFERENCES purchase_orders (id), 
	FOREIGN KEY(purchase_order_item_id) REFERENCES purchase_order_items (id), 
	FOREIGN KEY(received_by) REFERENCES users (id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id), 
	FOREIGN KEY(customer_invoice_id) REFERENCES customer_invoices (id), 
	FOREIGN KEY(dispatch_note_id) REFERENCES dispatch_notes (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id), 
	FOREIGN KEY(issued_by) REFERENCES users (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_serial_item ON item_serial_numbers (item_id);
CREATE INDEX ix_serial_po_item ON item_serial_numbers (purchase_order_item_id);
CREATE UNIQUE INDEX uq_item_serial_notnull ON item_serial_numbers (item_id, serial_no) WHERE serial_no IS NOT NULL;
CREATE INDEX ix_serial_status ON item_serial_numbers (status);
CREATE INDEX ix_serial_dispatch ON item_serial_numbers (dispatch_note_id);
GO

CREATE TABLE vendor_payments (
	id INTEGER NOT NULL IDENTITY, 
	payment_no VARCHAR(40) NOT NULL, 
	payment_date DATETIME NOT NULL, 
	vendor_id INTEGER NOT NULL, 
	bill_id INTEGER NULL, 
	mode VARCHAR(20) NOT NULL, 
	reference NVARCHAR(100) NULL, 
	amount NUMERIC(18, 2) NOT NULL, 
	notes NVARCHAR(500) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (payment_no), 
	FOREIGN KEY(vendor_id) REFERENCES vendors (id), 
	FOREIGN KEY(bill_id) REFERENCES vendor_bills (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
GO

CREATE TABLE item_serial_events (
	id INTEGER NOT NULL IDENTITY, 
	serial_id INTEGER NOT NULL, 
	event_type VARCHAR(30) NOT NULL, 
	reference_table VARCHAR(50) NULL, 
	reference_id INTEGER NULL, 
	notes NVARCHAR(max) NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(serial_id) REFERENCES item_serial_numbers (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);
CREATE INDEX ix_serial_event_serial ON item_serial_events (serial_id);
GO

-- Append-only protection for audit/approval/login/status history tables
CREATE TRIGGER trg_audit_logs_immutable ON audit_logs INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('audit_logs is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
CREATE TRIGGER trg_login_history_immutable ON login_history INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('login_history is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
CREATE TRIGGER trg_approval_history_immutable ON approval_history INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('approval_history is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
CREATE TRIGGER trg_order_status_history_immutable ON order_status_history INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('order_status_history is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
CREATE TRIGGER trg_quotation_approval_history_immutable ON quotation_approval_history INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('quotation_approval_history is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
CREATE TRIGGER trg_boq_approval_history_immutable ON boq_approval_history INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('boq_approval_history is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
CREATE TRIGGER trg_drawing_history_immutable ON drawing_history INSTEAD OF UPDATE, DELETE AS BEGIN RAISERROR('drawing_history is append-only', 16, 1); ROLLBACK TRANSACTION; END;
GO
-- Recommended: grant the ERP service login INSERT/SELECT only on audit_logs and login_history.