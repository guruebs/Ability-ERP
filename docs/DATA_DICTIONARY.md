# Data Dictionary – Ability Automation ERP (Phase 1 + Phase 2)

Generated from the application models. PK = primary key, FK = foreign key.

## audit_logs

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| user_id | INTEGER | Y |  |  |
| username | VARCHAR(60) | Y |  |  |
| department | VARCHAR(10) | Y |  |  |
| module | VARCHAR(40) | N |  |  |
| record_id | NVARCHAR(60) | Y |  |  |
| order_id | INTEGER | Y |  |  |
| order_no | VARCHAR(40) | Y |  |  |
| event_type | VARCHAR(40) | N |  |  |
| previous_value | NVARCHAR(max) | Y |  |  |
| new_value | NVARCHAR(max) | Y |  |  |
| ip_address | VARCHAR(64) | Y |  |  |
| device_info | NVARCHAR(300) | Y |  |  |
| remarks | NVARCHAR(1000) | Y |  |  |
| created_at | DATETIME | N |  |  |
| prev_hash | VARCHAR(64) | N |  |  |
| entry_hash | VARCHAR(64) | N |  |  |

## departments

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| code | VARCHAR(10) | N | UQ |  |
| name | NVARCHAR(100) | N |  |  |
| description | NVARCHAR(500) | Y |  |  |
| data_scope | VARCHAR(20) | N |  |  |
| commercial_access | BIT | N |  |  |
| is_active | BIT | N |  |  |
| created_at | DATETIME | N |  |  |

## document_categories

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| code | VARCHAR(20) | N | PK |  |
| sort_order | INTEGER | N |  |  |
| name | NVARCHAR(100) | N |  |  |
| folder_name | VARCHAR(80) | N |  |  |
| view_departments | VARCHAR(200) | N |  |  |
| upload_departments | VARCHAR(200) | N |  |  |
| is_mandatory | BIT | N |  |  |

## leave_types

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| code | VARCHAR(10) | N | UQ |  |
| name | NVARCHAR(60) | N |  |  |
| annual_quota | NUMERIC(5, 1) | N |  |  |
| carry_forward | BIT | N |  |  |
| is_active | BIT | N |  |  |

## sequences

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| name | VARCHAR(30) | N |  |  |
| period | VARCHAR(20) | N |  |  |
| last_value | INTEGER | N |  |  |

## store_bins

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| bin_code | VARCHAR(30) | N | UQ |  |
| name | NVARCHAR(150) | N |  |  |
| warehouse | NVARCHAR(80) | N |  |  |
| location_hint | NVARCHAR(200) | Y |  |  |
| is_active | BIT | N |  |  |
| created_at | DATETIME | N |  |  |

## roles

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| name | NVARCHAR(100) | N | UQ |  |
| department_id | INTEGER | N | FK | departments.id |
| level | VARCHAR(20) | N |  |  |
| description | NVARCHAR(500) | Y |  |  |
| is_active | BIT | N |  |  |
| created_at | DATETIME | N |  |  |

## role_permissions

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| role_id | INTEGER | N | FK | roles.id |
| module | VARCHAR(40) | N |  |  |
| action | VARCHAR(20) | N |  |  |

## users

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_code | VARCHAR(20) | N | UQ |  |
| username | VARCHAR(60) | N | UQ |  |
| email | VARCHAR(120) | Y |  |  |
| full_name | NVARCHAR(120) | N |  |  |
| phone | VARCHAR(20) | Y |  |  |
| designation | NVARCHAR(100) | Y |  |  |
| department_id | INTEGER | N | FK | departments.id |
| role_id | INTEGER | N | FK | roles.id |
| password_hash | VARCHAR(100) | N |  |  |
| mfa_secret | VARCHAR(64) | Y |  |  |
| mfa_enabled | BIT | N |  |  |
| is_active | BIT | N |  |  |
| failed_attempts | INTEGER | N |  |  |
| locked_until | DATETIME | Y |  |  |
| must_change_password | BIT | N |  |  |
| last_login_at | DATETIME | Y |  |  |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## appraisal_cycles

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| code | VARCHAR(30) | N | UQ |  |
| name | NVARCHAR(150) | N |  |  |
| period | VARCHAR(15) | N |  |  |
| start_date | DATETIME | N |  |  |
| end_date | DATETIME | N |  |  |
| self_review_due | DATETIME | Y |  |  |
| manager_review_due | DATETIME | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| description | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## attendance_month_locks

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| year | INTEGER | N |  |  |
| month | INTEGER | N |  |  |
| locked_at | DATETIME | N |  |  |
| locked_by | INTEGER | Y | FK | users.id |
| auto_locked | BIT | N |  |  |
| unlocked_at | DATETIME | Y |  |  |
| unlocked_by | INTEGER | Y | FK | users.id |
| unlock_reason | NVARCHAR(max) | Y |  |  |

## backup_snapshots

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| snapshot_name | VARCHAR(100) | N | UQ |  |
| scope | VARCHAR(30) | N |  |  |
| target_kind | VARCHAR(30) | N |  |  |
| file_path | NVARCHAR(500) | N |  |  |
| size_bytes | INTEGER | N |  |  |
| sha256 | VARCHAR(64) | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |

## customers

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| customer_code | VARCHAR(30) | N | UQ |  |
| name | NVARCHAR(200) | N |  |  |
| customer_type | VARCHAR(30) | Y |  |  |
| industry | NVARCHAR(100) | Y |  |  |
| gstin | VARCHAR(20) | Y |  |  |
| pan | VARCHAR(12) | Y |  |  |
| address | NVARCHAR(500) | Y |  |  |
| city | NVARCHAR(80) | Y |  |  |
| state | NVARCHAR(80) | Y |  |  |
| pincode | VARCHAR(10) | Y |  |  |
| country | NVARCHAR(60) | N |  |  |
| contact_person | NVARCHAR(120) | Y |  |  |
| contact_email | VARCHAR(120) | Y |  |  |
| contact_phone | VARCHAR(20) | Y |  |  |
| payment_terms | NVARCHAR(300) | Y |  |  |
| credit_limit | NUMERIC(18, 2) | Y |  |  |
| is_active | BIT | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## employees

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_id | VARCHAR(20) | N | UQ |  |
| user_id | INTEGER | Y | FK | users.id |
| full_name | NVARCHAR(200) | N |  |  |
| date_of_birth | DATETIME | Y |  |  |
| gender | VARCHAR(10) | Y |  |  |
| marital_status | VARCHAR(20) | Y |  |  |
| blood_group | VARCHAR(5) | Y |  |  |
| personal_email | NVARCHAR(150) | Y |  |  |
| personal_phone | NVARCHAR(30) | Y |  |  |
| pan | VARCHAR(10) | Y |  |  |
| aadhar | VARCHAR(12) | Y |  |  |
| passport_no | VARCHAR(20) | Y |  |  |
| address_line1 | NVARCHAR(300) | Y |  |  |
| address_line2 | NVARCHAR(300) | Y |  |  |
| city | NVARCHAR(100) | Y |  |  |
| state | NVARCHAR(100) | Y |  |  |
| pincode | VARCHAR(10) | Y |  |  |
| country | NVARCHAR(100) | N |  |  |
| permanent_address | NVARCHAR(max) | Y |  |  |
| bank_name | NVARCHAR(150) | Y |  |  |
| bank_account_no | VARCHAR(30) | Y |  |  |
| bank_ifsc | VARCHAR(15) | Y |  |  |
| bank_branch | NVARCHAR(150) | Y |  |  |
| date_of_joining | DATETIME | Y |  |  |
| designation | NVARCHAR(150) | Y |  |  |
| department_id | INTEGER | Y | FK | departments.id |
| employment_type | VARCHAR(20) | N |  |  |
| reporting_to_id | INTEGER | Y | FK | employees.id |
| ctc_annual | NUMERIC(14, 2) | N |  |  |
| basic_monthly | NUMERIC(12, 2) | N |  |  |
| hra_monthly | NUMERIC(12, 2) | N |  |  |
| special_allowance_monthly | NUMERIC(12, 2) | N |  |  |
| pf_applicable | BIT | N |  |  |
| emergency_contact_name | NVARCHAR(200) | Y |  |  |
| emergency_contact_phone | NVARCHAR(30) | Y |  |  |
| emergency_contact_relation | NVARCHAR(50) | Y |  |  |
| is_active | BIT | N |  |  |
| photo_path | NVARCHAR(500) | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## inventory_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| item_code | VARCHAR(40) | N | UQ |  |
| name | NVARCHAR(250) | N |  |  |
| category | NVARCHAR(80) | Y |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| specification | NVARCHAR(500) | Y |  |  |
| unit | VARCHAR(15) | N |  |  |
| hsn_code | VARCHAR(15) | Y |  |  |
| reorder_level | NUMERIC(14, 3) | N |  |  |
| current_stock | NUMERIC(18, 3) | N |  |  |
| standard_cost | NUMERIC(18, 2) | Y |  |  |
| is_active | BIT | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## login_history

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| user_id | INTEGER | Y | FK | users.id |
| username | VARCHAR(60) | N |  |  |
| event | VARCHAR(40) | N |  |  |
| ip_address | VARCHAR(64) | Y |  |  |
| device_info | NVARCHAR(300) | Y |  |  |
| remarks | NVARCHAR(300) | Y |  |  |
| created_at | DATETIME | N |  |  |

## monthly_targets

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| financial_year | VARCHAR(10) | N |  |  |
| month | INTEGER | N |  |  |
| target_value | NUMERIC(18, 2) | N |  |  |
| notes | NVARCHAR(500) | Y |  |  |
| updated_by | INTEGER | Y | FK | users.id |
| updated_at | DATETIME | N |  |  |

## notifications

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| created_at | DATETIME | N |  |  |
| severity | VARCHAR(10) | N |  |  |
| module | VARCHAR(30) | N |  |  |
| event | VARCHAR(40) | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| body | NVARCHAR(max) | Y |  |  |
| link_path | NVARCHAR(500) | Y |  |  |
| record_ref | NVARCHAR(80) | Y |  |  |
| target_user_id | INTEGER | Y | FK | users.id |
| target_department | VARCHAR(10) | Y |  |  |
| actor_user_id | INTEGER | Y | FK | users.id |
| is_read | BIT | N |  |  |
| read_at | DATETIME | Y |  |  |

## qr_tokens

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| token | VARCHAR(40) | N | UQ |  |
| entity_type | VARCHAR(20) | N |  |  |
| entity_id | INTEGER | N |  |  |
| label | NVARCHAR(250) | Y |  |  |
| revoked | BIT | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| last_scanned_at | DATETIME | Y |  |  |
| scan_count | INTEGER | N |  |  |

## system_settings

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| key | VARCHAR(60) | N | PK |  |
| value | NVARCHAR(1000) | N |  |  |
| description | NVARCHAR(300) | Y |  |  |
| updated_at | DATETIME | N |  |  |
| updated_by | INTEGER | Y | FK | users.id |

## user_sessions

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | VARCHAR(40) | N | PK |  |
| user_id | INTEGER | N | FK | users.id |
| created_at | DATETIME | N |  |  |
| last_activity_at | DATETIME | N |  |  |
| ip_address | VARCHAR(64) | Y |  |  |
| device_info | NVARCHAR(300) | Y |  |  |
| revoked | BIT | N |  |  |
| revoked_reason | VARCHAR(40) | Y |  |  |

## vendors

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| vendor_code | VARCHAR(40) | N | UQ |  |
| name | NVARCHAR(200) | N |  |  |
| category | NVARCHAR(100) | Y |  |  |
| gstin | VARCHAR(15) | Y |  |  |
| pan | VARCHAR(10) | Y |  |  |
| address | NVARCHAR(max) | Y |  |  |
| city | NVARCHAR(80) | Y |  |  |
| state | NVARCHAR(80) | Y |  |  |
| pincode | VARCHAR(10) | Y |  |  |
| contact_person | NVARCHAR(120) | Y |  |  |
| contact_email | VARCHAR(120) | Y |  |  |
| contact_phone | VARCHAR(30) | Y |  |  |
| payment_terms | NVARCHAR(200) | Y |  |  |
| rating | NUMERIC(3, 1) | Y |  |  |
| is_active | BIT | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## appraisal_forms

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| cycle_id | INTEGER | N | FK | appraisal_cycles.id |
| employee_id | INTEGER | N | FK | employees.id |
| reporting_to_id | INTEGER | Y | FK | employees.id |
| status | VARCHAR(20) | N |  |  |
| self_highlights | NVARCHAR(max) | Y |  |  |
| self_challenges | NVARCHAR(max) | Y |  |  |
| self_development | NVARCHAR(max) | Y |  |  |
| self_submitted_at | DATETIME | Y |  |  |
| manager_strengths | NVARCHAR(max) | Y |  |  |
| manager_improvements | NVARCHAR(max) | Y |  |  |
| manager_recommendation | VARCHAR(30) | Y |  |  |
| manager_overall_rating | NUMERIC(3, 1) | Y |  |  |
| manager_submitted_at | DATETIME | Y |  |  |
| manager_submitted_by | INTEGER | Y | FK | users.id |
| hr_comments | NVARCHAR(max) | Y |  |  |
| final_score | NUMERIC(4, 2) | Y |  |  |
| final_rating | VARCHAR(20) | Y |  |  |
| finalized_at | DATETIME | Y |  |  |
| finalized_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## assets

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| asset_code | VARCHAR(30) | N | UQ |  |
| category | VARCHAR(30) | N |  |  |
| name | NVARCHAR(200) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| serial_no | NVARCHAR(120) | Y |  |  |
| tag_no | NVARCHAR(60) | Y |  |  |
| specifications | NVARCHAR(max) | Y |  |  |
| purchase_date | DATETIME | Y |  |  |
| purchase_cost | NUMERIC(14, 2) | N |  |  |
| warranty_end | DATETIME | Y |  |  |
| vendor_id | INTEGER | Y | FK | vendors.id |
| location | NVARCHAR(150) | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| current_assignee_id | INTEGER | Y | FK | employees.id |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## attendance_days

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_id | INTEGER | N | FK | employees.id |
| on_date | DATETIME | N |  |  |
| status | VARCHAR(15) | N |  |  |
| in_time | VARCHAR(10) | Y |  |  |
| out_time | VARCHAR(10) | Y |  |  |
| remarks | NVARCHAR(250) | Y |  |  |
| marked_by | INTEGER | Y | FK | users.id |
| marked_at | DATETIME | N |  |  |

## crm_leads

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| lead_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| company_name | NVARCHAR(200) | N |  |  |
| contact_person | NVARCHAR(120) | Y |  |  |
| designation | NVARCHAR(100) | Y |  |  |
| phone | VARCHAR(30) | Y |  |  |
| email | VARCHAR(120) | Y |  |  |
| city | NVARCHAR(80) | Y |  |  |
| state | NVARCHAR(80) | Y |  |  |
| industry | NVARCHAR(100) | Y |  |  |
| source | NVARCHAR(80) | Y |  |  |
| expected_value | NUMERIC(18, 2) | Y |  |  |
| expected_closure | DATETIME | Y |  |  |
| stage | VARCHAR(20) | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| owner_id | INTEGER | Y | FK | users.id |
| converted_customer_id | INTEGER | Y | FK | customers.id |
| converted_enquiry_id | INTEGER | Y |  |  |
| lost_reason | NVARCHAR(500) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## employee_documents

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_id | INTEGER | N | FK | employees.id |
| category | VARCHAR(30) | N |  |  |
| file_name | NVARCHAR(300) | N |  |  |
| stored_path | NVARCHAR(500) | N |  |  |
| mime_type | VARCHAR(100) | Y |  |  |
| size_bytes | INTEGER | N |  |  |
| sha256 | VARCHAR(64) | Y |  |  |
| uploaded_by | INTEGER | Y | FK | users.id |
| uploaded_at | DATETIME | N |  |  |

## leave_applications

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_id | INTEGER | N | FK | employees.id |
| leave_type_id | INTEGER | N | FK | leave_types.id |
| from_date | DATETIME | N |  |  |
| to_date | DATETIME | N |  |  |
| days | NUMERIC(4, 1) | N |  |  |
| reason | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| approver_remarks | NVARCHAR(max) | Y |  |  |
| applied_at | DATETIME | N |  |  |

## leave_balances

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_id | INTEGER | N | FK | employees.id |
| leave_type_id | INTEGER | N | FK | leave_types.id |
| year | INTEGER | N |  |  |
| opening | NUMERIC(5, 1) | N |  |  |
| used | NUMERIC(5, 1) | N |  |  |

## portal_users

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| customer_id | INTEGER | N | FK | customers.id |
| email | VARCHAR(120) | N | UQ |  |
| full_name | NVARCHAR(150) | N |  |  |
| phone | VARCHAR(30) | Y |  |  |
| designation | NVARCHAR(100) | Y |  |  |
| password_hash | VARCHAR(100) | N |  |  |
| is_active | BIT | N |  |  |
| last_login_at | DATETIME | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## projects

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| project_code | VARCHAR(40) | N | UQ |  |
| name | NVARCHAR(200) | N |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| location | NVARCHAR(300) | Y |  |  |
| status | VARCHAR(30) | N |  |  |
| created_at | DATETIME | N |  |  |

## salary_slips

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| employee_id | INTEGER | N | FK | employees.id |
| year | INTEGER | N |  |  |
| month | INTEGER | N |  |  |
| working_days | NUMERIC(5, 1) | N |  |  |
| present_days | NUMERIC(5, 1) | N |  |  |
| lop_days | NUMERIC(5, 1) | N |  |  |
| basic | NUMERIC(12, 2) | N |  |  |
| hra | NUMERIC(12, 2) | N |  |  |
| special_allowance | NUMERIC(12, 2) | N |  |  |
| other_earnings | NUMERIC(12, 2) | N |  |  |
| pf_deduction | NUMERIC(12, 2) | N |  |  |
| pt_deduction | NUMERIC(12, 2) | N |  |  |
| tax_deduction | NUMERIC(12, 2) | N |  |  |
| other_deductions | NUMERIC(12, 2) | N |  |  |
| gross | NUMERIC(12, 2) | N |  |  |
| deductions_total | NUMERIC(12, 2) | N |  |  |
| net_pay | NUMERIC(12, 2) | N |  |  |
| status | VARCHAR(15) | N |  |  |
| generated_by | INTEGER | Y | FK | users.id |
| generated_at | DATETIME | N |  |  |

## appraisal_goals

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| form_id | INTEGER | N | FK | appraisal_forms.id |
| seq | INTEGER | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| description | NVARCHAR(max) | Y |  |  |
| weight | NUMERIC(5, 2) | N |  |  |
| self_score | NUMERIC(3, 1) | Y |  |  |
| self_comment | NVARCHAR(max) | Y |  |  |
| manager_score | NUMERIC(3, 1) | Y |  |  |
| manager_comment | NVARCHAR(max) | Y |  |  |
| created_at | DATETIME | N |  |  |

## asset_assignments

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| asset_id | INTEGER | N | FK | assets.id |
| employee_id | INTEGER | N | FK | employees.id |
| issue_date | DATETIME | N |  |  |
| expected_return_date | DATETIME | Y |  |  |
| return_date | DATETIME | Y |  |  |
| condition_on_issue | VARCHAR(15) | N |  |  |
| condition_on_return | VARCHAR(15) | Y |  |  |
| purpose | NVARCHAR(300) | Y |  |  |
| issue_notes | NVARCHAR(max) | Y |  |  |
| return_notes | NVARCHAR(max) | Y |  |  |
| issued_by | INTEGER | Y | FK | users.id |
| returned_to | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## asset_movements

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| asset_id | INTEGER | N | FK | assets.id |
| from_location | NVARCHAR(200) | Y |  |  |
| to_location | NVARCHAR(200) | N |  |  |
| moved_at | DATETIME | N |  |  |
| moved_by | INTEGER | Y | FK | users.id |
| employee_id | INTEGER | Y | FK | employees.id |
| remarks | NVARCHAR(max) | Y |  |  |
| created_at | DATETIME | N |  |  |

## crm_enquiries

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| enquiry_no | VARCHAR(40) | N | UQ |  |
| so_no | VARCHAR(40) | Y |  |  |
| financial_year | VARCHAR(10) | N |  |  |
| enquiry_date | DATETIME | N |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| lead_id | INTEGER | Y | FK | crm_leads.id |
| project_name | NVARCHAR(200) | N |  |  |
| project_location | NVARCHAR(300) | Y |  |  |
| business_segment | NVARCHAR(100) | Y |  |  |
| rfq_reference | NVARCHAR(100) | Y |  |  |
| scope | NVARCHAR(max) | Y |  |  |
| expected_value | NUMERIC(18, 2) | Y |  |  |
| expected_closure | DATETIME | Y |  |  |
| priority | VARCHAR(10) | N |  |  |
| stage | VARCHAR(20) | N |  |  |
| owner_id | INTEGER | Y | FK | users.id |
| next_action | NVARCHAR(300) | Y |  |  |
| next_action_date | DATETIME | Y |  |  |
| lost_reason | NVARCHAR(500) | Y |  |  |
| remarks | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## portal_sessions

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | VARCHAR(40) | N | PK |  |
| portal_user_id | INTEGER | N | FK | portal_users.id |
| created_at | DATETIME | N |  |  |
| last_activity_at | DATETIME | N |  |  |
| ip_address | VARCHAR(64) | Y |  |  |
| revoked | BIT | N |  |  |

## sales_orders

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| order_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| order_date | DATETIME | N |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| project_id | INTEGER | Y | FK | projects.id |
| project_name | NVARCHAR(200) | N |  |  |
| project_location | NVARCHAR(300) | Y |  |  |
| business_segment | NVARCHAR(100) | Y |  |  |
| customer_po_no | NVARCHAR(80) | Y |  |  |
| customer_po_date | DATETIME | Y |  |  |
| order_value | NUMERIC(18, 2) | N |  |  |
| gst_percent | NUMERIC(5, 2) | N |  |  |
| currency | VARCHAR(5) | N |  |  |
| delivery_date | DATETIME | Y |  |  |
| payment_terms | NVARCHAR(max) | Y |  |  |
| delivery_terms | NVARCHAR(max) | Y |  |  |
| warranty_terms | NVARCHAR(max) | Y |  |  |
| ld_terms | NVARCHAR(max) | Y |  |  |
| other_terms | NVARCHAR(max) | Y |  |  |
| technical_specs | NVARCHAR(max) | Y |  |  |
| priority | VARCHAR(10) | N |  |  |
| status | VARCHAR(30) | N |  |  |
| sales_owner_id | INTEGER | Y | FK | users.id |
| project_manager_id | INTEGER | Y | FK | users.id |
| folder_path | NVARCHAR(400) | Y |  |  |
| remarks | NVARCHAR(max) | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| quotation_id | INTEGER | Y |  |  |
| enquiry_id | INTEGER | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## amc_contracts

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| contract_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| title | NVARCHAR(250) | N |  |  |
| site_location | NVARCHAR(300) | Y |  |  |
| amc_type | VARCHAR(20) | N |  |  |
| start_date | DATETIME | N |  |  |
| end_date | DATETIME | N |  |  |
| visits_per_year | INTEGER | N |  |  |
| response_hours | INTEGER | N |  |  |
| contract_value | NUMERIC(18, 2) | N |  |  |
| scope | NVARCHAR(max) | Y |  |  |
| exclusions | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## approval_history

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| entity_type | VARCHAR(30) | N |  |  |
| entity_id | INTEGER | N |  |  |
| order_id | INTEGER | Y | FK | sales_orders.id |
| version_id | INTEGER | Y |  |  |
| action | VARCHAR(30) | N |  |  |
| action_by | INTEGER | Y | FK | users.id |
| action_at | DATETIME | N |  |  |
| remarks | NVARCHAR(500) | Y |  |  |

## commissioning_reports

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| report_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| customer_id | INTEGER | N | FK | customers.id |
| site_location | NVARCHAR(300) | Y |  |  |
| commissioning_date | DATETIME | Y |  |  |
| engineer_id | INTEGER | Y | FK | users.id |
| customer_witness | NVARCHAR(150) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| outcome | VARCHAR(20) | N |  |  |
| snag_count | INTEGER | N |  |  |
| remarks | NVARCHAR(max) | Y |  |  |
| submitted_by | INTEGER | Y | FK | users.id |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## crm_enquiry_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| enquiry_id | INTEGER | N | FK | crm_enquiries.id |
| line_no | INTEGER | N |  |  |
| description | NVARCHAR(500) | N |  |  |
| panel_type | VARCHAR(30) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## dispatch_notes

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| dn_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| dn_date | DATETIME | N |  |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| customer_id | INTEGER | N | FK | customers.id |
| gate_pass_no | VARCHAR(40) | Y |  |  |
| transporter | NVARCHAR(150) | Y |  |  |
| vehicle_no | VARCHAR(30) | Y |  |  |
| lr_no | VARCHAR(40) | Y |  |  |
| lr_date | DATETIME | Y |  |  |
| eway_bill_no | VARCHAR(30) | Y |  |  |
| dispatch_address | NVARCHAR(max) | Y |  |  |
| total_packages | INTEGER | Y |  |  |
| gross_weight_kg | NUMERIC(14, 3) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| delivered_at | DATETIME | Y |  |  |
| receiver_name | NVARCHAR(120) | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## documents

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| doc_no | VARCHAR(40) | N | UQ |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| category_code | VARCHAR(20) | N | FK | document_categories.code |
| title | NVARCHAR(250) | N |  |  |
| description | NVARCHAR(1000) | Y |  |  |
| current_revision | INTEGER | N |  |  |
| current_version_id | INTEGER | Y |  |  |
| status | VARCHAR(30) | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## expense_claims

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| claim_no | VARCHAR(30) | N | UQ |  |
| employee_id | INTEGER | N | FK | employees.id |
| user_id | INTEGER | N | FK | users.id |
| title | NVARCHAR(200) | N |  |  |
| category | VARCHAR(25) | N |  |  |
| order_id | INTEGER | Y | FK | sales_orders.id |
| from_date | DATETIME | Y |  |  |
| to_date | DATETIME | Y |  |  |
| total_amount | NUMERIC(14, 2) | N |  |  |
| currency | VARCHAR(5) | N |  |  |
| status | VARCHAR(15) | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| rejection_reason | NVARCHAR(max) | Y |  |  |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| reimbursed_by | INTEGER | Y | FK | users.id |
| reimbursed_at | DATETIME | Y |  |  |
| reimbursement_ref | NVARCHAR(100) | Y |  |  |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## meeting_minutes

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| mom_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| meeting_date | DATETIME | N |  |  |
| order_id | INTEGER | Y | FK | sales_orders.id |
| customer_id | INTEGER | Y | FK | customers.id |
| mom_type | VARCHAR(15) | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| venue | NVARCHAR(200) | Y |  |  |
| attendees | NVARCHAR(max) | Y |  |  |
| discussion | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## order_assignments

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| department_id | INTEGER | N | FK | departments.id |
| assigned_by | INTEGER | Y | FK | users.id |
| assigned_at | DATETIME | N |  |  |

## order_milestones

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| seq | INTEGER | N |  |  |
| label | NVARCHAR(100) | N |  |  |
| target_date | DATETIME | Y |  |  |
| actual_date | DATETIME | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| owner_dept_code | VARCHAR(5) | Y |  |  |
| notes | NVARCHAR(500) | Y |  |  |
| updated_by | INTEGER | Y | FK | users.id |
| updated_at | DATETIME | N |  |  |

## order_status_history

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| from_status | VARCHAR(30) | Y |  |  |
| to_status | VARCHAR(30) | N |  |  |
| changed_by | INTEGER | Y | FK | users.id |
| changed_at | DATETIME | N |  |  |
| remarks | NVARCHAR(500) | Y |  |  |

## quotations

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| quotation_no | VARCHAR(50) | N | UQ |  |
| base_no | VARCHAR(40) | N |  |  |
| revision | INTEGER | N |  |  |
| financial_year | VARCHAR(10) | N |  |  |
| quotation_date | DATETIME | N |  |  |
| valid_until | DATETIME | Y |  |  |
| enquiry_id | INTEGER | Y | FK | crm_enquiries.id |
| customer_id | INTEGER | N | FK | customers.id |
| project_name | NVARCHAR(200) | N |  |  |
| project_location | NVARCHAR(300) | Y |  |  |
| business_segment | NVARCHAR(100) | Y |  |  |
| currency | VARCHAR(5) | N |  |  |
| overhead_percent | NUMERIC(6, 2) | N |  |  |
| margin_percent | NUMERIC(6, 2) | N |  |  |
| discount_percent | NUMERIC(6, 2) | N |  |  |
| freight_amount | NUMERIC(18, 2) | N |  |  |
| gst_percent | NUMERIC(5, 2) | N |  |  |
| base_cost | NUMERIC(18, 2) | N |  |  |
| list_price | NUMERIC(18, 2) | N |  |  |
| discount_amount | NUMERIC(18, 2) | N |  |  |
| net_price | NUMERIC(18, 2) | N |  |  |
| tax_amount | NUMERIC(18, 2) | N |  |  |
| grand_total | NUMERIC(18, 2) | N |  |  |
| payment_terms | NVARCHAR(max) | Y |  |  |
| delivery_terms | NVARCHAR(max) | Y |  |  |
| warranty_terms | NVARCHAR(max) | Y |  |  |
| validity_terms | NVARCHAR(max) | Y |  |  |
| scope_of_supply | NVARCHAR(max) | Y |  |  |
| exclusions | NVARCHAR(max) | Y |  |  |
| remarks | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| required_approval | VARCHAR(10) | N |  |  |
| submitted_by | INTEGER | Y | FK | users.id |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| sales_owner_id | INTEGER | Y | FK | users.id |
| converted_order_id | INTEGER | Y | FK | sales_orders.id |
| previous_revision_id | INTEGER | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## sales_order_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| line_no | INTEGER | N |  |  |
| description | NVARCHAR(500) | N |  |  |
| panel_type | VARCHAR(30) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_price | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| hsn_code | VARCHAR(15) | Y |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## site_tasks

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| title | NVARCHAR(250) | N |  |  |
| category | VARCHAR(25) | N |  |  |
| assigned_to | INTEGER | Y | FK | users.id |
| plan_date | DATETIME | Y |  |  |
| actual_date | DATETIME | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| priority | VARCHAR(10) | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## timesheets

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| user_id | INTEGER | N | FK | users.id |
| work_date | DATETIME | N |  |  |
| order_id | INTEGER | Y | FK | sales_orders.id |
| activity | VARCHAR(30) | N |  |  |
| hours | NUMERIC(5, 2) | N |  |  |
| description | NVARCHAR(500) | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## warranty_certificates

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| cert_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| customer_id | INTEGER | N | FK | customers.id |
| coverage | NVARCHAR(500) | Y |  |  |
| start_basis | VARCHAR(20) | N |  |  |
| starts_on | DATETIME | N |  |  |
| ends_on | DATETIME | N |  |  |
| serial_numbers | NVARCHAR(max) | Y |  |  |
| terms | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## amc_visits

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| amc_id | INTEGER | N | FK | amc_contracts.id |
| seq | INTEGER | N |  |  |
| scheduled_date | DATETIME | N |  |  |
| actual_date | DATETIME | Y |  |  |
| engineer_id | INTEGER | Y | FK | users.id |
| status | VARCHAR(15) | N |  |  |
| findings | NVARCHAR(max) | Y |  |  |
| report_no | VARCHAR(40) | Y |  |  |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## boqs

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| boq_no | VARCHAR(50) | N | UQ |  |
| base_no | VARCHAR(40) | N |  |  |
| revision | INTEGER | N |  |  |
| financial_year | VARCHAR(10) | N |  |  |
| boq_date | DATETIME | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| customer_id | INTEGER | Y | FK | customers.id |
| enquiry_id | INTEGER | Y | FK | crm_enquiries.id |
| quotation_id | INTEGER | Y | FK | quotations.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| project_name | NVARCHAR(200) | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| previous_revision_id | INTEGER | Y |  |  |
| submitted_by | INTEGER | Y | FK | users.id |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## customer_invoices

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| invoice_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| invoice_date | DATETIME | N |  |  |
| due_date | DATETIME | Y |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| dn_id | INTEGER | Y | FK | dispatch_notes.id |
| invoice_type | VARCHAR(20) | N |  |  |
| subtotal | NUMERIC(18, 2) | N |  |  |
| gst_percent | NUMERIC(5, 2) | N |  |  |
| tax_amount | NUMERIC(18, 2) | N |  |  |
| grand_total | NUMERIC(18, 2) | N |  |  |
| received_amount | NUMERIC(18, 2) | N |  |  |
| status | VARCHAR(20) | N |  |  |
| narration | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## dispatch_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| dn_id | INTEGER | N | FK | dispatch_notes.id |
| line_no | INTEGER | N |  |  |
| description | NVARCHAR(500) | N |  |  |
| panel_type | VARCHAR(30) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| serial_no | NVARCHAR(100) | Y |  |  |
| package_no | NVARCHAR(50) | Y |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## document_versions

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| document_id | INTEGER | N | FK | documents.id |
| revision | INTEGER | N |  |  |
| original_filename | NVARCHAR(260) | N |  |  |
| relative_path | NVARCHAR(500) | N |  |  |
| file_size | BIGINT | N |  |  |
| mime_type | VARCHAR(120) | Y |  |  |
| sha256 | VARCHAR(64) | N |  |  |
| change_note | NVARCHAR(500) | Y |  |  |
| status | VARCHAR(30) | N |  |  |
| uploaded_by | INTEGER | Y | FK | users.id |
| uploaded_at | DATETIME | N |  |  |

## expense_claim_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| claim_id | INTEGER | N | FK | expense_claims.id |
| expense_date | DATETIME | N |  |  |
| category | VARCHAR(25) | N |  |  |
| description | NVARCHAR(300) | N |  |  |
| amount | NUMERIC(14, 2) | N |  |  |
| merchant | NVARCHAR(200) | Y |  |  |
| receipt_file_name | NVARCHAR(300) | Y |  |  |
| receipt_stored_path | NVARCHAR(500) | Y |  |  |
| receipt_mime | VARCHAR(100) | Y |  |  |
| receipt_size | INTEGER | N |  |  |
| receipt_sha256 | VARCHAR(64) | Y |  |  |
| created_at | DATETIME | N |  |  |

## mom_actions

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| mom_id | INTEGER | N | FK | meeting_minutes.id |
| seq | INTEGER | N |  |  |
| action | NVARCHAR(500) | N |  |  |
| owner_id | INTEGER | Y | FK | users.id |
| owner_name | NVARCHAR(120) | Y |  |  |
| due_date | DATETIME | Y |  |  |
| status | VARCHAR(15) | N |  |  |
| closure_remarks | NVARCHAR(500) | Y |  |  |

## production_jobs

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| job_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| order_item_id | INTEGER | Y | FK | sales_order_items.id |
| title | NVARCHAR(250) | N |  |  |
| panel_type | VARCHAR(30) | Y |  |  |
| planned_quantity | NUMERIC(14, 3) | N |  |  |
| completed_quantity | NUMERIC(14, 3) | N |  |  |
| plan_start | DATETIME | Y |  |  |
| plan_finish | DATETIME | Y |  |  |
| actual_start | DATETIME | Y |  |  |
| actual_finish | DATETIME | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| priority | VARCHAR(10) | N |  |  |
| owner_id | INTEGER | Y | FK | users.id |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## quotation_approval_history

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| quotation_id | INTEGER | N | FK | quotations.id |
| action | VARCHAR(30) | N |  |  |
| action_by | INTEGER | Y | FK | users.id |
| action_at | DATETIME | N |  |  |
| remarks | NVARCHAR(500) | Y |  |  |

## quotation_costing_lines

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| quotation_id | INTEGER | N | FK | quotations.id |
| line_no | INTEGER | N |  |  |
| item_line_no | INTEGER | Y |  |  |
| category | VARCHAR(30) | N |  |  |
| description | NVARCHAR(400) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_cost | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## quotation_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| quotation_id | INTEGER | N | FK | quotations.id |
| line_no | INTEGER | N |  |  |
| description | NVARCHAR(500) | N |  |  |
| panel_type | VARCHAR(30) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_cost | NUMERIC(18, 2) | N |  |  |
| unit_price | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| hsn_code | VARCHAR(15) | Y |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## service_tickets

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| ticket_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| raised_date | DATETIME | N |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| amc_id | INTEGER | Y | FK | amc_contracts.id |
| source | VARCHAR(15) | N |  |  |
| category | VARCHAR(20) | N |  |  |
| priority | VARCHAR(10) | N |  |  |
| subject | NVARCHAR(250) | N |  |  |
| description | NVARCHAR(max) | Y |  |  |
| site_location | NVARCHAR(300) | Y |  |  |
| contact_name | NVARCHAR(120) | Y |  |  |
| contact_phone | VARCHAR(30) | Y |  |  |
| sla_response_hours | INTEGER | N |  |  |
| sla_closure_hours | INTEGER | N |  |  |
| assigned_to | INTEGER | Y | FK | users.id |
| status | VARCHAR(15) | N |  |  |
| resolution | NVARCHAR(max) | Y |  |  |
| resolved_at | DATETIME | Y |  |  |
| closed_at | DATETIME | Y |  |  |
| portal_user_id | INTEGER | Y | FK | portal_users.id |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## bill_of_materials

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| bom_no | VARCHAR(50) | N | UQ |  |
| base_no | VARCHAR(40) | N |  |  |
| revision | INTEGER | N |  |  |
| financial_year | VARCHAR(10) | N |  |  |
| bom_date | DATETIME | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| quotation_id | INTEGER | Y | FK | quotations.id |
| boq_id | INTEGER | Y | FK | boqs.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| customer_id | INTEGER | Y | FK | customers.id |
| project_name | NVARCHAR(200) | Y |  |  |
| total_cost | NUMERIC(18, 2) | N |  |  |
| status | VARCHAR(20) | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| snapshot_quotation_total | NUMERIC(18, 2) | Y |  |  |
| snapshot_cost_total | NUMERIC(18, 2) | Y |  |  |
| snapshot_margin | NUMERIC(18, 2) | Y |  |  |
| snapshot_margin_pct | NUMERIC(6, 2) | Y |  |  |
| snapshot_quotation_revision | INTEGER | Y |  |  |
| frozen_at | DATETIME | Y |  |  |
| frozen_by | INTEGER | Y | FK | users.id |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## boq_approval_history

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| boq_id | INTEGER | N | FK | boqs.id |
| action | VARCHAR(30) | N |  |  |
| action_by | INTEGER | Y | FK | users.id |
| action_at | DATETIME | N |  |  |
| remarks | NVARCHAR(500) | Y |  |  |

## boq_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| boq_id | INTEGER | N | FK | boqs.id |
| line_no | INTEGER | N |  |  |
| item_code | VARCHAR(40) | Y |  |  |
| description | NVARCHAR(500) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| specification | NVARCHAR(500) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## customer_invoice_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| invoice_id | INTEGER | N | FK | customer_invoices.id |
| line_no | INTEGER | N |  |  |
| description | NVARCHAR(500) | N |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_price | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| hsn_code | VARCHAR(15) | Y |  |  |

## customer_receipts

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| receipt_no | VARCHAR(40) | N | UQ |  |
| receipt_date | DATETIME | N |  |  |
| customer_id | INTEGER | N | FK | customers.id |
| invoice_id | INTEGER | Y | FK | customer_invoices.id |
| mode | VARCHAR(20) | N |  |  |
| reference | NVARCHAR(100) | Y |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| notes | NVARCHAR(500) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |

## drawings

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| drawing_no | VARCHAR(50) | N | UQ |  |
| base_no | VARCHAR(40) | N |  |  |
| revision | INTEGER | N |  |  |
| financial_year | VARCHAR(10) | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| drawing_type | VARCHAR(20) | N |  |  |
| customer_id | INTEGER | Y | FK | customers.id |
| boq_id | INTEGER | Y | FK | boqs.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| project_name | NVARCHAR(200) | Y |  |  |
| description | NVARCHAR(max) | Y |  |  |
| file_path | VARCHAR(500) | Y |  |  |
| original_filename | NVARCHAR(260) | Y |  |  |
| file_size | INTEGER | Y |  |  |
| sha256_hash | VARCHAR(64) | Y |  |  |
| mime_type | VARCHAR(100) | Y |  |  |
| status | VARCHAR(25) | N |  |  |
| submitted_by | INTEGER | Y | FK | users.id |
| submitted_at | DATETIME | Y |  |  |
| internal_approved_by | INTEGER | Y | FK | users.id |
| internal_approved_at | DATETIME | Y |  |  |
| sent_to_customer_by | INTEGER | Y | FK | users.id |
| sent_to_customer_at | DATETIME | Y |  |  |
| customer_decision | VARCHAR(20) | Y |  |  |
| customer_decision_at | DATETIME | Y |  |  |
| customer_remarks | NVARCHAR(max) | Y |  |  |
| recorded_by | INTEGER | Y | FK | users.id |
| previous_revision_id | INTEGER | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## production_stages

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| job_id | INTEGER | N | FK | production_jobs.id |
| seq | INTEGER | N |  |  |
| label | NVARCHAR(100) | N |  |  |
| status | VARCHAR(20) | N |  |  |
| actual_start | DATETIME | Y |  |  |
| actual_finish | DATETIME | Y |  |  |
| remarks | NVARCHAR(500) | Y |  |  |
| updated_at | DATETIME | N |  |  |

## qa_reports

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| report_no | VARCHAR(40) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| report_type | VARCHAR(20) | N |  |  |
| order_id | INTEGER | N | FK | sales_orders.id |
| job_id | INTEGER | Y | FK | production_jobs.id |
| title | NVARCHAR(250) | N |  |  |
| test_date | DATETIME | Y |  |  |
| customer_witness | NVARCHAR(150) | Y |  |  |
| result | VARCHAR(20) | N |  |  |
| status | VARCHAR(20) | N |  |  |
| severity | VARCHAR(10) | Y |  |  |
| corrective_action | NVARCHAR(max) | Y |  |  |
| closed_at | DATETIME | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| submitted_by | INTEGER | Y | FK | users.id |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## rfqs

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| rfq_no | VARCHAR(50) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| rfq_date | DATETIME | N |  |  |
| title | NVARCHAR(250) | N |  |  |
| boq_id | INTEGER | Y | FK | boqs.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| customer_id | INTEGER | Y | FK | customers.id |
| project_name | NVARCHAR(200) | Y |  |  |
| due_date | DATETIME | Y |  |  |
| delivery_location | NVARCHAR(300) | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| awarded_vendor_id | INTEGER | Y | FK | vendors.id |
| awarded_quote_id | INTEGER | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## service_ticket_updates

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| ticket_id | INTEGER | N | FK | service_tickets.id |
| update_type | VARCHAR(20) | N |  |  |
| message | NVARCHAR(max) | N |  |  |
| actor_user_id | INTEGER | Y | FK | users.id |
| actor_portal_user_id | INTEGER | Y | FK | portal_users.id |
| actor_name | NVARCHAR(120) | Y |  |  |
| created_at | DATETIME | N |  |  |

## bom_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| bom_id | INTEGER | N | FK | bill_of_materials.id |
| line_no | INTEGER | N |  |  |
| part_no | VARCHAR(60) | Y |  |  |
| description | NVARCHAR(500) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| specification | NVARCHAR(500) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_cost | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| quotation_item_id | INTEGER | Y | FK | quotation_items.id |
| boq_item_id | INTEGER | Y | FK | boq_items.id |
| preferred_vendor_id | INTEGER | Y | FK | vendors.id |
| remarks | NVARCHAR(300) | Y |  |  |
| source_rfq_id | INTEGER | Y | FK | rfqs.id |

## drawing_history

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| drawing_id | INTEGER | N | FK | drawings.id |
| action | VARCHAR(30) | N |  |  |
| action_by | INTEGER | Y | FK | users.id |
| action_at | DATETIME | N |  |  |
| remarks | NVARCHAR(500) | Y |  |  |

## qa_checkpoints

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| report_id | INTEGER | N | FK | qa_reports.id |
| seq | INTEGER | N |  |  |
| parameter | NVARCHAR(250) | N |  |  |
| expected | NVARCHAR(150) | Y |  |  |
| measured | NVARCHAR(150) | Y |  |  |
| result | VARCHAR(10) | N |  |  |
| remarks | NVARCHAR(500) | Y |  |  |

## rfq_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| rfq_id | INTEGER | N | FK | rfqs.id |
| line_no | INTEGER | N |  |  |
| item_code | VARCHAR(40) | Y |  |  |
| description | NVARCHAR(500) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| specification | NVARCHAR(500) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## rfq_vendors

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| rfq_id | INTEGER | N | FK | rfqs.id |
| vendor_id | INTEGER | N | FK | vendors.id |
| invited_at | DATETIME | N |  |  |

## service_ticket_attachments

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| ticket_id | INTEGER | N | FK | service_tickets.id |
| update_id | INTEGER | Y | FK | service_ticket_updates.id |
| stored_path | NVARCHAR(500) | N |  |  |
| original_name | NVARCHAR(250) | N |  |  |
| mime_type | VARCHAR(80) | N |  |  |
| size_bytes | INTEGER | N |  |  |
| sha256 | VARCHAR(64) | Y |  |  |
| source | VARCHAR(20) | N |  |  |
| uploader_user_id | INTEGER | Y | FK | users.id |
| uploader_portal_id | INTEGER | Y | FK | portal_users.id |
| uploader_name | NVARCHAR(120) | Y |  |  |
| created_at | DATETIME | N |  |  |

## vendor_quotes

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| rfq_id | INTEGER | N | FK | rfqs.id |
| vendor_id | INTEGER | N | FK | vendors.id |
| quote_ref | VARCHAR(60) | Y |  |  |
| quote_date | DATETIME | Y |  |  |
| validity_days | INTEGER | Y |  |  |
| payment_terms | NVARCHAR(200) | Y |  |  |
| delivery_days | INTEGER | Y |  |  |
| freight_amount | NUMERIC(18, 2) | N |  |  |
| gst_percent | NUMERIC(5, 2) | N |  |  |
| discount_percent | NUMERIC(5, 2) | N |  |  |
| subtotal | NUMERIC(18, 2) | N |  |  |
| discount_amount | NUMERIC(18, 2) | N |  |  |
| net_amount | NUMERIC(18, 2) | N |  |  |
| tax_amount | NUMERIC(18, 2) | N |  |  |
| grand_total | NUMERIC(18, 2) | N |  |  |
| remarks | NVARCHAR(max) | Y |  |  |
| is_awarded | BIT | N |  |  |
| received_at | DATETIME | N |  |  |
| captured_by | INTEGER | Y | FK | users.id |

## purchase_orders

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| po_no | VARCHAR(50) | N | UQ |  |
| financial_year | VARCHAR(10) | N |  |  |
| po_date | DATETIME | N |  |  |
| vendor_id | INTEGER | N | FK | vendors.id |
| rfq_id | INTEGER | Y | FK | rfqs.id |
| quote_id | INTEGER | Y | FK | vendor_quotes.id |
| order_id | INTEGER | Y | FK | sales_orders.id |
| boq_id | INTEGER | Y | FK | boqs.id |
| title | NVARCHAR(250) | N |  |  |
| delivery_location | NVARCHAR(300) | Y |  |  |
| delivery_date | DATETIME | Y |  |  |
| payment_terms | NVARCHAR(200) | Y |  |  |
| gst_percent | NUMERIC(5, 2) | N |  |  |
| currency | VARCHAR(5) | N |  |  |
| freight_amount | NUMERIC(18, 2) | N |  |  |
| subtotal | NUMERIC(18, 2) | N |  |  |
| tax_amount | NUMERIC(18, 2) | N |  |  |
| grand_total | NUMERIC(18, 2) | N |  |  |
| terms_notes | NVARCHAR(max) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| submitted_by | INTEGER | Y | FK | users.id |
| submitted_at | DATETIME | Y |  |  |
| approved_by | INTEGER | Y | FK | users.id |
| approved_at | DATETIME | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## vendor_quote_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| quote_id | INTEGER | N | FK | vendor_quotes.id |
| rfq_item_id | INTEGER | Y | FK | rfq_items.id |
| line_no | INTEGER | N |  |  |
| description | NVARCHAR(500) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_price | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| lead_time_days | INTEGER | Y |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## purchase_order_items

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| po_id | INTEGER | N | FK | purchase_orders.id |
| line_no | INTEGER | N |  |  |
| item_code | VARCHAR(40) | Y |  |  |
| description | NVARCHAR(500) | N |  |  |
| make | NVARCHAR(100) | Y |  |  |
| model | NVARCHAR(100) | Y |  |  |
| quantity | NUMERIC(14, 3) | N |  |  |
| unit | VARCHAR(15) | N |  |  |
| unit_price | NUMERIC(18, 2) | N |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| hsn_code | VARCHAR(15) | Y |  |  |
| remarks | NVARCHAR(300) | Y |  |  |

## stock_movements

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| movement_no | VARCHAR(40) | N | UQ |  |
| item_id | INTEGER | N | FK | inventory_items.id |
| bin_id | INTEGER | Y | FK | store_bins.id |
| movement_type | VARCHAR(15) | N |  |  |
| quantity | NUMERIC(18, 3) | N |  |  |
| unit_cost | NUMERIC(18, 2) | Y |  |  |
| order_id | INTEGER | Y | FK | sales_orders.id |
| po_id | INTEGER | Y | FK | purchase_orders.id |
| job_card_id | INTEGER | Y | FK | production_jobs.id |
| reference | NVARCHAR(100) | Y |  |  |
| remarks | NVARCHAR(500) | Y |  |  |
| moved_by | INTEGER | Y | FK | users.id |
| moved_at | DATETIME | N |  |  |

## vendor_bills

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| bill_no | VARCHAR(50) | N | UQ |  |
| vendor_ref_no | VARCHAR(60) | Y |  |  |
| bill_date | DATETIME | N |  |  |
| due_date | DATETIME | Y |  |  |
| vendor_id | INTEGER | N | FK | vendors.id |
| po_id | INTEGER | Y | FK | purchase_orders.id |
| subtotal | NUMERIC(18, 2) | N |  |  |
| gst_percent | NUMERIC(5, 2) | N |  |  |
| tax_amount | NUMERIC(18, 2) | N |  |  |
| grand_total | NUMERIC(18, 2) | N |  |  |
| paid_amount | NUMERIC(18, 2) | N |  |  |
| status | VARCHAR(20) | N |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## item_serial_numbers

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| item_id | INTEGER | N | FK | inventory_items.id |
| serial_no | NVARCHAR(120) | Y |  |  |
| status | VARCHAR(20) | N |  |  |
| supplier_id | INTEGER | Y | FK | vendors.id |
| purchase_order_id | INTEGER | Y | FK | purchase_orders.id |
| purchase_order_item_id | INTEGER | Y | FK | purchase_order_items.id |
| grn_reference | NVARCHAR(60) | Y |  |  |
| received_date | DATETIME | Y |  |  |
| received_by | INTEGER | Y | FK | users.id |
| customer_id | INTEGER | Y | FK | customers.id |
| customer_invoice_id | INTEGER | Y | FK | customer_invoices.id |
| dispatch_note_id | INTEGER | Y | FK | dispatch_notes.id |
| project_id | INTEGER | Y | FK | projects.id |
| issued_date | DATETIME | Y |  |  |
| issued_by | INTEGER | Y | FK | users.id |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |
| updated_at | DATETIME | N |  |  |

## vendor_payments

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| payment_no | VARCHAR(40) | N | UQ |  |
| payment_date | DATETIME | N |  |  |
| vendor_id | INTEGER | N | FK | vendors.id |
| bill_id | INTEGER | Y | FK | vendor_bills.id |
| mode | VARCHAR(20) | N |  |  |
| reference | NVARCHAR(100) | Y |  |  |
| amount | NUMERIC(18, 2) | N |  |  |
| notes | NVARCHAR(500) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |

## item_serial_events

| Column | Type (SQL Server) | Null | Key | References |
|---|---|---|---|---|
| id | INTEGER | N | PK |  |
| serial_id | INTEGER | N | FK | item_serial_numbers.id |
| event_type | VARCHAR(30) | N |  |  |
| reference_table | VARCHAR(50) | Y |  |  |
| reference_id | INTEGER | Y |  |  |
| notes | NVARCHAR(max) | Y |  |  |
| created_by | INTEGER | Y | FK | users.id |
| created_at | DATETIME | N |  |  |


## ER diagram (Mermaid)

```mermaid
erDiagram
  audit_logs {
    INTEGER id PK
    INTEGER user_id
    VARCHAR username
    VARCHAR department
    VARCHAR module
    NVARCHAR record_id
    INTEGER order_id
    VARCHAR order_no
    VARCHAR event_type
    NVARCHAR previous_value
    NVARCHAR new_value
    VARCHAR ip_address
    NVARCHAR device_info
    NVARCHAR remarks
    DATETIME created_at
    VARCHAR prev_hash
    VARCHAR entry_hash
  }
  departments {
    INTEGER id PK
    VARCHAR code
    NVARCHAR name
    NVARCHAR description
    VARCHAR data_scope
    BIT commercial_access
    BIT is_active
    DATETIME created_at
  }
  document_categories {
    VARCHAR code PK
    INTEGER sort_order
    NVARCHAR name
    VARCHAR folder_name
    VARCHAR view_departments
    VARCHAR upload_departments
    BIT is_mandatory
  }
  leave_types {
    INTEGER id PK
    VARCHAR code
    NVARCHAR name
    NUMERIC annual_quota
    BIT carry_forward
    BIT is_active
  }
  sequences {
    INTEGER id PK
    VARCHAR name
    VARCHAR period
    INTEGER last_value
  }
  store_bins {
    INTEGER id PK
    VARCHAR bin_code
    NVARCHAR name
    NVARCHAR warehouse
    NVARCHAR location_hint
    BIT is_active
    DATETIME created_at
  }
  roles {
    INTEGER id PK
    NVARCHAR name
    INTEGER department_id FK
    VARCHAR level
    NVARCHAR description
    BIT is_active
    DATETIME created_at
  }
  role_permissions {
    INTEGER id PK
    INTEGER role_id FK
    VARCHAR module
    VARCHAR action
  }
  users {
    INTEGER id PK
    VARCHAR employee_code
    VARCHAR username
    VARCHAR email
    NVARCHAR full_name
    VARCHAR phone
    NVARCHAR designation
    INTEGER department_id FK
    INTEGER role_id FK
    VARCHAR password_hash
    VARCHAR mfa_secret
    BIT mfa_enabled
    BIT is_active
    INTEGER failed_attempts
    DATETIME locked_until
    BIT must_change_password
    DATETIME last_login_at
    DATETIME created_at
    DATETIME updated_at
  }
  appraisal_cycles {
    INTEGER id PK
    VARCHAR code
    NVARCHAR name
    VARCHAR period
    DATETIME start_date
    DATETIME end_date
    DATETIME self_review_due
    DATETIME manager_review_due
    VARCHAR status
    NVARCHAR description
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  attendance_month_locks {
    INTEGER id PK
    INTEGER year
    INTEGER month
    DATETIME locked_at
    INTEGER locked_by FK
    BIT auto_locked
    DATETIME unlocked_at
    INTEGER unlocked_by FK
    NVARCHAR unlock_reason
  }
  backup_snapshots {
    INTEGER id PK
    VARCHAR snapshot_name
    VARCHAR scope
    VARCHAR target_kind
    NVARCHAR file_path
    INTEGER size_bytes
    VARCHAR sha256
    NVARCHAR notes
    VARCHAR status
    INTEGER created_by FK
    DATETIME created_at
  }
  customers {
    INTEGER id PK
    VARCHAR customer_code
    NVARCHAR name
    VARCHAR customer_type
    NVARCHAR industry
    VARCHAR gstin
    VARCHAR pan
    NVARCHAR address
    NVARCHAR city
    NVARCHAR state
    VARCHAR pincode
    NVARCHAR country
    NVARCHAR contact_person
    VARCHAR contact_email
    VARCHAR contact_phone
    NVARCHAR payment_terms
    NUMERIC credit_limit
    BIT is_active
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  employees {
    INTEGER id PK
    VARCHAR employee_id
    INTEGER user_id FK
    NVARCHAR full_name
    DATETIME date_of_birth
    VARCHAR gender
    VARCHAR marital_status
    VARCHAR blood_group
    NVARCHAR personal_email
    NVARCHAR personal_phone
    VARCHAR pan
    VARCHAR aadhar
    VARCHAR passport_no
    NVARCHAR address_line1
    NVARCHAR address_line2
    NVARCHAR city
    NVARCHAR state
    VARCHAR pincode
    NVARCHAR country
    NVARCHAR permanent_address
    NVARCHAR bank_name
    VARCHAR bank_account_no
    VARCHAR bank_ifsc
    NVARCHAR bank_branch
    DATETIME date_of_joining
    NVARCHAR designation
    INTEGER department_id FK
    VARCHAR employment_type
    INTEGER reporting_to_id FK
    NUMERIC ctc_annual
    NUMERIC basic_monthly
    NUMERIC hra_monthly
    NUMERIC special_allowance_monthly
    BIT pf_applicable
    NVARCHAR emergency_contact_name
    NVARCHAR emergency_contact_phone
    NVARCHAR emergency_contact_relation
    BIT is_active
    NVARCHAR photo_path
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  inventory_items {
    INTEGER id PK
    VARCHAR item_code
    NVARCHAR name
    NVARCHAR category
    NVARCHAR make
    NVARCHAR model
    NVARCHAR specification
    VARCHAR unit
    VARCHAR hsn_code
    NUMERIC reorder_level
    NUMERIC current_stock
    NUMERIC standard_cost
    BIT is_active
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  login_history {
    INTEGER id PK
    INTEGER user_id FK
    VARCHAR username
    VARCHAR event
    VARCHAR ip_address
    NVARCHAR device_info
    NVARCHAR remarks
    DATETIME created_at
  }
  monthly_targets {
    INTEGER id PK
    VARCHAR financial_year
    INTEGER month
    NUMERIC target_value
    NVARCHAR notes
    INTEGER updated_by FK
    DATETIME updated_at
  }
  notifications {
    INTEGER id PK
    DATETIME created_at
    VARCHAR severity
    VARCHAR module
    VARCHAR event
    NVARCHAR title
    NVARCHAR body
    NVARCHAR link_path
    NVARCHAR record_ref
    INTEGER target_user_id FK
    VARCHAR target_department
    INTEGER actor_user_id FK
    BIT is_read
    DATETIME read_at
  }
  qr_tokens {
    INTEGER id PK
    VARCHAR token
    VARCHAR entity_type
    INTEGER entity_id
    NVARCHAR label
    BIT revoked
    INTEGER created_by FK
    DATETIME created_at
    DATETIME last_scanned_at
    INTEGER scan_count
  }
  system_settings {
    VARCHAR key PK
    NVARCHAR value
    NVARCHAR description
    DATETIME updated_at
    INTEGER updated_by FK
  }
  user_sessions {
    VARCHAR id PK
    INTEGER user_id FK
    DATETIME created_at
    DATETIME last_activity_at
    VARCHAR ip_address
    NVARCHAR device_info
    BIT revoked
    VARCHAR revoked_reason
  }
  vendors {
    INTEGER id PK
    VARCHAR vendor_code
    NVARCHAR name
    NVARCHAR category
    VARCHAR gstin
    VARCHAR pan
    NVARCHAR address
    NVARCHAR city
    NVARCHAR state
    VARCHAR pincode
    NVARCHAR contact_person
    VARCHAR contact_email
    VARCHAR contact_phone
    NVARCHAR payment_terms
    NUMERIC rating
    BIT is_active
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  appraisal_forms {
    INTEGER id PK
    INTEGER cycle_id FK
    INTEGER employee_id FK
    INTEGER reporting_to_id FK
    VARCHAR status
    NVARCHAR self_highlights
    NVARCHAR self_challenges
    NVARCHAR self_development
    DATETIME self_submitted_at
    NVARCHAR manager_strengths
    NVARCHAR manager_improvements
    VARCHAR manager_recommendation
    NUMERIC manager_overall_rating
    DATETIME manager_submitted_at
    INTEGER manager_submitted_by FK
    NVARCHAR hr_comments
    NUMERIC final_score
    VARCHAR final_rating
    DATETIME finalized_at
    INTEGER finalized_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  assets {
    INTEGER id PK
    VARCHAR asset_code
    VARCHAR category
    NVARCHAR name
    NVARCHAR make
    NVARCHAR model
    NVARCHAR serial_no
    NVARCHAR tag_no
    NVARCHAR specifications
    DATETIME purchase_date
    NUMERIC purchase_cost
    DATETIME warranty_end
    INTEGER vendor_id FK
    NVARCHAR location
    VARCHAR status
    INTEGER current_assignee_id FK
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  attendance_days {
    INTEGER id PK
    INTEGER employee_id FK
    DATETIME on_date
    VARCHAR status
    VARCHAR in_time
    VARCHAR out_time
    NVARCHAR remarks
    INTEGER marked_by FK
    DATETIME marked_at
  }
  crm_leads {
    INTEGER id PK
    VARCHAR lead_no
    VARCHAR financial_year
    NVARCHAR company_name
    NVARCHAR contact_person
    NVARCHAR designation
    VARCHAR phone
    VARCHAR email
    NVARCHAR city
    NVARCHAR state
    NVARCHAR industry
    NVARCHAR source
    NUMERIC expected_value
    DATETIME expected_closure
    VARCHAR stage
    NVARCHAR notes
    INTEGER owner_id FK
    INTEGER converted_customer_id FK
    INTEGER converted_enquiry_id
    NVARCHAR lost_reason
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  employee_documents {
    INTEGER id PK
    INTEGER employee_id FK
    VARCHAR category
    NVARCHAR file_name
    NVARCHAR stored_path
    VARCHAR mime_type
    INTEGER size_bytes
    VARCHAR sha256
    INTEGER uploaded_by FK
    DATETIME uploaded_at
  }
  leave_applications {
    INTEGER id PK
    INTEGER employee_id FK
    INTEGER leave_type_id FK
    DATETIME from_date
    DATETIME to_date
    NUMERIC days
    NVARCHAR reason
    VARCHAR status
    INTEGER approved_by FK
    DATETIME approved_at
    NVARCHAR approver_remarks
    DATETIME applied_at
  }
  leave_balances {
    INTEGER id PK
    INTEGER employee_id FK
    INTEGER leave_type_id FK
    INTEGER year
    NUMERIC opening
    NUMERIC used
  }
  portal_users {
    INTEGER id PK
    INTEGER customer_id FK
    VARCHAR email
    NVARCHAR full_name
    VARCHAR phone
    NVARCHAR designation
    VARCHAR password_hash
    BIT is_active
    DATETIME last_login_at
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  projects {
    INTEGER id PK
    VARCHAR project_code
    NVARCHAR name
    INTEGER customer_id FK
    NVARCHAR location
    VARCHAR status
    DATETIME created_at
  }
  salary_slips {
    INTEGER id PK
    INTEGER employee_id FK
    INTEGER year
    INTEGER month
    NUMERIC working_days
    NUMERIC present_days
    NUMERIC lop_days
    NUMERIC basic
    NUMERIC hra
    NUMERIC special_allowance
    NUMERIC other_earnings
    NUMERIC pf_deduction
    NUMERIC pt_deduction
    NUMERIC tax_deduction
    NUMERIC other_deductions
    NUMERIC gross
    NUMERIC deductions_total
    NUMERIC net_pay
    VARCHAR status
    INTEGER generated_by FK
    DATETIME generated_at
  }
  appraisal_goals {
    INTEGER id PK
    INTEGER form_id FK
    INTEGER seq
    NVARCHAR title
    NVARCHAR description
    NUMERIC weight
    NUMERIC self_score
    NVARCHAR self_comment
    NUMERIC manager_score
    NVARCHAR manager_comment
    DATETIME created_at
  }
  asset_assignments {
    INTEGER id PK
    INTEGER asset_id FK
    INTEGER employee_id FK
    DATETIME issue_date
    DATETIME expected_return_date
    DATETIME return_date
    VARCHAR condition_on_issue
    VARCHAR condition_on_return
    NVARCHAR purpose
    NVARCHAR issue_notes
    NVARCHAR return_notes
    INTEGER issued_by FK
    INTEGER returned_to FK
    DATETIME created_at
    DATETIME updated_at
  }
  asset_movements {
    INTEGER id PK
    INTEGER asset_id FK
    NVARCHAR from_location
    NVARCHAR to_location
    DATETIME moved_at
    INTEGER moved_by FK
    INTEGER employee_id FK
    NVARCHAR remarks
    DATETIME created_at
  }
  crm_enquiries {
    INTEGER id PK
    VARCHAR enquiry_no
    VARCHAR so_no
    VARCHAR financial_year
    DATETIME enquiry_date
    INTEGER customer_id FK
    INTEGER lead_id FK
    NVARCHAR project_name
    NVARCHAR project_location
    NVARCHAR business_segment
    NVARCHAR rfq_reference
    NVARCHAR scope
    NUMERIC expected_value
    DATETIME expected_closure
    VARCHAR priority
    VARCHAR stage
    INTEGER owner_id FK
    NVARCHAR next_action
    DATETIME next_action_date
    NVARCHAR lost_reason
    NVARCHAR remarks
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  portal_sessions {
    VARCHAR id PK
    INTEGER portal_user_id FK
    DATETIME created_at
    DATETIME last_activity_at
    VARCHAR ip_address
    BIT revoked
  }
  sales_orders {
    INTEGER id PK
    VARCHAR order_no
    VARCHAR financial_year
    DATETIME order_date
    INTEGER customer_id FK
    INTEGER project_id FK
    NVARCHAR project_name
    NVARCHAR project_location
    NVARCHAR business_segment
    NVARCHAR customer_po_no
    DATETIME customer_po_date
    NUMERIC order_value
    NUMERIC gst_percent
    VARCHAR currency
    DATETIME delivery_date
    NVARCHAR payment_terms
    NVARCHAR delivery_terms
    NVARCHAR warranty_terms
    NVARCHAR ld_terms
    NVARCHAR other_terms
    NVARCHAR technical_specs
    VARCHAR priority
    VARCHAR status
    INTEGER sales_owner_id FK
    INTEGER project_manager_id FK
    NVARCHAR folder_path
    NVARCHAR remarks
    INTEGER approved_by FK
    DATETIME approved_at
    INTEGER quotation_id
    INTEGER enquiry_id
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  amc_contracts {
    INTEGER id PK
    VARCHAR contract_no
    VARCHAR financial_year
    INTEGER customer_id FK
    INTEGER order_id FK
    NVARCHAR title
    NVARCHAR site_location
    VARCHAR amc_type
    DATETIME start_date
    DATETIME end_date
    INTEGER visits_per_year
    INTEGER response_hours
    NUMERIC contract_value
    NVARCHAR scope
    NVARCHAR exclusions
    VARCHAR status
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  approval_history {
    INTEGER id PK
    VARCHAR entity_type
    INTEGER entity_id
    INTEGER order_id FK
    INTEGER version_id
    VARCHAR action
    INTEGER action_by FK
    DATETIME action_at
    NVARCHAR remarks
  }
  commissioning_reports {
    INTEGER id PK
    VARCHAR report_no
    VARCHAR financial_year
    INTEGER order_id FK
    INTEGER customer_id FK
    NVARCHAR site_location
    DATETIME commissioning_date
    INTEGER engineer_id FK
    NVARCHAR customer_witness
    VARCHAR status
    VARCHAR outcome
    INTEGER snag_count
    NVARCHAR remarks
    INTEGER submitted_by FK
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    DATETIME created_at
    DATETIME updated_at
  }
  crm_enquiry_items {
    INTEGER id PK
    INTEGER enquiry_id FK
    INTEGER line_no
    NVARCHAR description
    VARCHAR panel_type
    NUMERIC quantity
    VARCHAR unit
    NVARCHAR remarks
  }
  dispatch_notes {
    INTEGER id PK
    VARCHAR dn_no
    VARCHAR financial_year
    DATETIME dn_date
    INTEGER order_id FK
    INTEGER customer_id FK
    VARCHAR gate_pass_no
    NVARCHAR transporter
    VARCHAR vehicle_no
    VARCHAR lr_no
    DATETIME lr_date
    VARCHAR eway_bill_no
    NVARCHAR dispatch_address
    INTEGER total_packages
    NUMERIC gross_weight_kg
    VARCHAR status
    DATETIME delivered_at
    NVARCHAR receiver_name
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  documents {
    INTEGER id PK
    VARCHAR doc_no
    INTEGER order_id FK
    VARCHAR category_code FK
    NVARCHAR title
    NVARCHAR description
    INTEGER current_revision
    INTEGER current_version_id
    VARCHAR status
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  expense_claims {
    INTEGER id PK
    VARCHAR claim_no
    INTEGER employee_id FK
    INTEGER user_id FK
    NVARCHAR title
    VARCHAR category
    INTEGER order_id FK
    DATETIME from_date
    DATETIME to_date
    NUMERIC total_amount
    VARCHAR currency
    VARCHAR status
    NVARCHAR notes
    NVARCHAR rejection_reason
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    INTEGER reimbursed_by FK
    DATETIME reimbursed_at
    NVARCHAR reimbursement_ref
    DATETIME created_at
    DATETIME updated_at
  }
  meeting_minutes {
    INTEGER id PK
    VARCHAR mom_no
    VARCHAR financial_year
    DATETIME meeting_date
    INTEGER order_id FK
    INTEGER customer_id FK
    VARCHAR mom_type
    NVARCHAR title
    NVARCHAR venue
    NVARCHAR attendees
    NVARCHAR discussion
    VARCHAR status
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  order_assignments {
    INTEGER id PK
    INTEGER order_id FK
    INTEGER department_id FK
    INTEGER assigned_by FK
    DATETIME assigned_at
  }
  order_milestones {
    INTEGER id PK
    INTEGER order_id FK
    INTEGER seq
    NVARCHAR label
    DATETIME target_date
    DATETIME actual_date
    VARCHAR status
    VARCHAR owner_dept_code
    NVARCHAR notes
    INTEGER updated_by FK
    DATETIME updated_at
  }
  order_status_history {
    INTEGER id PK
    INTEGER order_id FK
    VARCHAR from_status
    VARCHAR to_status
    INTEGER changed_by FK
    DATETIME changed_at
    NVARCHAR remarks
  }
  quotations {
    INTEGER id PK
    VARCHAR quotation_no
    VARCHAR base_no
    INTEGER revision
    VARCHAR financial_year
    DATETIME quotation_date
    DATETIME valid_until
    INTEGER enquiry_id FK
    INTEGER customer_id FK
    NVARCHAR project_name
    NVARCHAR project_location
    NVARCHAR business_segment
    VARCHAR currency
    NUMERIC overhead_percent
    NUMERIC margin_percent
    NUMERIC discount_percent
    NUMERIC freight_amount
    NUMERIC gst_percent
    NUMERIC base_cost
    NUMERIC list_price
    NUMERIC discount_amount
    NUMERIC net_price
    NUMERIC tax_amount
    NUMERIC grand_total
    NVARCHAR payment_terms
    NVARCHAR delivery_terms
    NVARCHAR warranty_terms
    NVARCHAR validity_terms
    NVARCHAR scope_of_supply
    NVARCHAR exclusions
    NVARCHAR remarks
    VARCHAR status
    VARCHAR required_approval
    INTEGER submitted_by FK
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    INTEGER sales_owner_id FK
    INTEGER converted_order_id FK
    INTEGER previous_revision_id
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  sales_order_items {
    INTEGER id PK
    INTEGER order_id FK
    INTEGER line_no
    NVARCHAR description
    VARCHAR panel_type
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_price
    NUMERIC amount
    VARCHAR hsn_code
    NVARCHAR remarks
  }
  site_tasks {
    INTEGER id PK
    INTEGER order_id FK
    NVARCHAR title
    VARCHAR category
    INTEGER assigned_to FK
    DATETIME plan_date
    DATETIME actual_date
    VARCHAR status
    VARCHAR priority
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  timesheets {
    INTEGER id PK
    INTEGER user_id FK
    DATETIME work_date
    INTEGER order_id FK
    VARCHAR activity
    NUMERIC hours
    NVARCHAR description
    VARCHAR status
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    DATETIME created_at
    DATETIME updated_at
  }
  warranty_certificates {
    INTEGER id PK
    VARCHAR cert_no
    VARCHAR financial_year
    INTEGER order_id FK
    INTEGER customer_id FK
    NVARCHAR coverage
    VARCHAR start_basis
    DATETIME starts_on
    DATETIME ends_on
    NVARCHAR serial_numbers
    NVARCHAR terms
    VARCHAR status
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  amc_visits {
    INTEGER id PK
    INTEGER amc_id FK
    INTEGER seq
    DATETIME scheduled_date
    DATETIME actual_date
    INTEGER engineer_id FK
    VARCHAR status
    NVARCHAR findings
    VARCHAR report_no
    DATETIME created_at
    DATETIME updated_at
  }
  boqs {
    INTEGER id PK
    VARCHAR boq_no
    VARCHAR base_no
    INTEGER revision
    VARCHAR financial_year
    DATETIME boq_date
    NVARCHAR title
    INTEGER customer_id FK
    INTEGER enquiry_id FK
    INTEGER quotation_id FK
    INTEGER order_id FK
    NVARCHAR project_name
    NVARCHAR notes
    VARCHAR status
    INTEGER previous_revision_id
    INTEGER submitted_by FK
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  customer_invoices {
    INTEGER id PK
    VARCHAR invoice_no
    VARCHAR financial_year
    DATETIME invoice_date
    DATETIME due_date
    INTEGER customer_id FK
    INTEGER order_id FK
    INTEGER dn_id FK
    VARCHAR invoice_type
    NUMERIC subtotal
    NUMERIC gst_percent
    NUMERIC tax_amount
    NUMERIC grand_total
    NUMERIC received_amount
    VARCHAR status
    NVARCHAR narration
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  dispatch_items {
    INTEGER id PK
    INTEGER dn_id FK
    INTEGER line_no
    NVARCHAR description
    VARCHAR panel_type
    NUMERIC quantity
    VARCHAR unit
    NVARCHAR serial_no
    NVARCHAR package_no
    NVARCHAR remarks
  }
  document_versions {
    INTEGER id PK
    INTEGER document_id FK
    INTEGER revision
    NVARCHAR original_filename
    NVARCHAR relative_path
    BIGINT file_size
    VARCHAR mime_type
    VARCHAR sha256
    NVARCHAR change_note
    VARCHAR status
    INTEGER uploaded_by FK
    DATETIME uploaded_at
  }
  expense_claim_items {
    INTEGER id PK
    INTEGER claim_id FK
    DATETIME expense_date
    VARCHAR category
    NVARCHAR description
    NUMERIC amount
    NVARCHAR merchant
    NVARCHAR receipt_file_name
    NVARCHAR receipt_stored_path
    VARCHAR receipt_mime
    INTEGER receipt_size
    VARCHAR receipt_sha256
    DATETIME created_at
  }
  mom_actions {
    INTEGER id PK
    INTEGER mom_id FK
    INTEGER seq
    NVARCHAR action
    INTEGER owner_id FK
    NVARCHAR owner_name
    DATETIME due_date
    VARCHAR status
    NVARCHAR closure_remarks
  }
  production_jobs {
    INTEGER id PK
    VARCHAR job_no
    VARCHAR financial_year
    INTEGER order_id FK
    INTEGER order_item_id FK
    NVARCHAR title
    VARCHAR panel_type
    NUMERIC planned_quantity
    NUMERIC completed_quantity
    DATETIME plan_start
    DATETIME plan_finish
    DATETIME actual_start
    DATETIME actual_finish
    VARCHAR status
    VARCHAR priority
    INTEGER owner_id FK
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  quotation_approval_history {
    INTEGER id PK
    INTEGER quotation_id FK
    VARCHAR action
    INTEGER action_by FK
    DATETIME action_at
    NVARCHAR remarks
  }
  quotation_costing_lines {
    INTEGER id PK
    INTEGER quotation_id FK
    INTEGER line_no
    INTEGER item_line_no
    VARCHAR category
    NVARCHAR description
    NVARCHAR make
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_cost
    NUMERIC amount
    NVARCHAR remarks
  }
  quotation_items {
    INTEGER id PK
    INTEGER quotation_id FK
    INTEGER line_no
    NVARCHAR description
    VARCHAR panel_type
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_cost
    NUMERIC unit_price
    NUMERIC amount
    VARCHAR hsn_code
    NVARCHAR remarks
  }
  service_tickets {
    INTEGER id PK
    VARCHAR ticket_no
    VARCHAR financial_year
    DATETIME raised_date
    INTEGER customer_id FK
    INTEGER order_id FK
    INTEGER amc_id FK
    VARCHAR source
    VARCHAR category
    VARCHAR priority
    NVARCHAR subject
    NVARCHAR description
    NVARCHAR site_location
    NVARCHAR contact_name
    VARCHAR contact_phone
    INTEGER sla_response_hours
    INTEGER sla_closure_hours
    INTEGER assigned_to FK
    VARCHAR status
    NVARCHAR resolution
    DATETIME resolved_at
    DATETIME closed_at
    INTEGER portal_user_id FK
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  bill_of_materials {
    INTEGER id PK
    VARCHAR bom_no
    VARCHAR base_no
    INTEGER revision
    VARCHAR financial_year
    DATETIME bom_date
    NVARCHAR title
    INTEGER quotation_id FK
    INTEGER boq_id FK
    INTEGER order_id FK
    INTEGER customer_id FK
    NVARCHAR project_name
    NUMERIC total_cost
    VARCHAR status
    NVARCHAR notes
    NUMERIC snapshot_quotation_total
    NUMERIC snapshot_cost_total
    NUMERIC snapshot_margin
    NUMERIC snapshot_margin_pct
    INTEGER snapshot_quotation_revision
    DATETIME frozen_at
    INTEGER frozen_by FK
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  boq_approval_history {
    INTEGER id PK
    INTEGER boq_id FK
    VARCHAR action
    INTEGER action_by FK
    DATETIME action_at
    NVARCHAR remarks
  }
  boq_items {
    INTEGER id PK
    INTEGER boq_id FK
    INTEGER line_no
    VARCHAR item_code
    NVARCHAR description
    NVARCHAR make
    NVARCHAR model
    NVARCHAR specification
    NUMERIC quantity
    VARCHAR unit
    NVARCHAR remarks
  }
  customer_invoice_items {
    INTEGER id PK
    INTEGER invoice_id FK
    INTEGER line_no
    NVARCHAR description
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_price
    NUMERIC amount
    VARCHAR hsn_code
  }
  customer_receipts {
    INTEGER id PK
    VARCHAR receipt_no
    DATETIME receipt_date
    INTEGER customer_id FK
    INTEGER invoice_id FK
    VARCHAR mode
    NVARCHAR reference
    NUMERIC amount
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
  }
  drawings {
    INTEGER id PK
    VARCHAR drawing_no
    VARCHAR base_no
    INTEGER revision
    VARCHAR financial_year
    NVARCHAR title
    VARCHAR drawing_type
    INTEGER customer_id FK
    INTEGER boq_id FK
    INTEGER order_id FK
    NVARCHAR project_name
    NVARCHAR description
    VARCHAR file_path
    NVARCHAR original_filename
    INTEGER file_size
    VARCHAR sha256_hash
    VARCHAR mime_type
    VARCHAR status
    INTEGER submitted_by FK
    DATETIME submitted_at
    INTEGER internal_approved_by FK
    DATETIME internal_approved_at
    INTEGER sent_to_customer_by FK
    DATETIME sent_to_customer_at
    VARCHAR customer_decision
    DATETIME customer_decision_at
    NVARCHAR customer_remarks
    INTEGER recorded_by FK
    INTEGER previous_revision_id
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  production_stages {
    INTEGER id PK
    INTEGER job_id FK
    INTEGER seq
    NVARCHAR label
    VARCHAR status
    DATETIME actual_start
    DATETIME actual_finish
    NVARCHAR remarks
    DATETIME updated_at
  }
  qa_reports {
    INTEGER id PK
    VARCHAR report_no
    VARCHAR financial_year
    VARCHAR report_type
    INTEGER order_id FK
    INTEGER job_id FK
    NVARCHAR title
    DATETIME test_date
    NVARCHAR customer_witness
    VARCHAR result
    VARCHAR status
    VARCHAR severity
    NVARCHAR corrective_action
    DATETIME closed_at
    NVARCHAR notes
    INTEGER submitted_by FK
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  rfqs {
    INTEGER id PK
    VARCHAR rfq_no
    VARCHAR financial_year
    DATETIME rfq_date
    NVARCHAR title
    INTEGER boq_id FK
    INTEGER order_id FK
    INTEGER customer_id FK
    NVARCHAR project_name
    DATETIME due_date
    NVARCHAR delivery_location
    NVARCHAR notes
    VARCHAR status
    INTEGER awarded_vendor_id FK
    INTEGER awarded_quote_id
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  service_ticket_updates {
    INTEGER id PK
    INTEGER ticket_id FK
    VARCHAR update_type
    NVARCHAR message
    INTEGER actor_user_id FK
    INTEGER actor_portal_user_id FK
    NVARCHAR actor_name
    DATETIME created_at
  }
  bom_items {
    INTEGER id PK
    INTEGER bom_id FK
    INTEGER line_no
    VARCHAR part_no
    NVARCHAR description
    NVARCHAR make
    NVARCHAR model
    NVARCHAR specification
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_cost
    NUMERIC amount
    INTEGER quotation_item_id FK
    INTEGER boq_item_id FK
    INTEGER preferred_vendor_id FK
    NVARCHAR remarks
    INTEGER source_rfq_id FK
  }
  drawing_history {
    INTEGER id PK
    INTEGER drawing_id FK
    VARCHAR action
    INTEGER action_by FK
    DATETIME action_at
    NVARCHAR remarks
  }
  qa_checkpoints {
    INTEGER id PK
    INTEGER report_id FK
    INTEGER seq
    NVARCHAR parameter
    NVARCHAR expected
    NVARCHAR measured
    VARCHAR result
    NVARCHAR remarks
  }
  rfq_items {
    INTEGER id PK
    INTEGER rfq_id FK
    INTEGER line_no
    VARCHAR item_code
    NVARCHAR description
    NVARCHAR make
    NVARCHAR model
    NVARCHAR specification
    NUMERIC quantity
    VARCHAR unit
    NVARCHAR remarks
  }
  rfq_vendors {
    INTEGER id PK
    INTEGER rfq_id FK
    INTEGER vendor_id FK
    DATETIME invited_at
  }
  service_ticket_attachments {
    INTEGER id PK
    INTEGER ticket_id FK
    INTEGER update_id FK
    NVARCHAR stored_path
    NVARCHAR original_name
    VARCHAR mime_type
    INTEGER size_bytes
    VARCHAR sha256
    VARCHAR source
    INTEGER uploader_user_id FK
    INTEGER uploader_portal_id FK
    NVARCHAR uploader_name
    DATETIME created_at
  }
  vendor_quotes {
    INTEGER id PK
    INTEGER rfq_id FK
    INTEGER vendor_id FK
    VARCHAR quote_ref
    DATETIME quote_date
    INTEGER validity_days
    NVARCHAR payment_terms
    INTEGER delivery_days
    NUMERIC freight_amount
    NUMERIC gst_percent
    NUMERIC discount_percent
    NUMERIC subtotal
    NUMERIC discount_amount
    NUMERIC net_amount
    NUMERIC tax_amount
    NUMERIC grand_total
    NVARCHAR remarks
    BIT is_awarded
    DATETIME received_at
    INTEGER captured_by FK
  }
  purchase_orders {
    INTEGER id PK
    VARCHAR po_no
    VARCHAR financial_year
    DATETIME po_date
    INTEGER vendor_id FK
    INTEGER rfq_id FK
    INTEGER quote_id FK
    INTEGER order_id FK
    INTEGER boq_id FK
    NVARCHAR title
    NVARCHAR delivery_location
    DATETIME delivery_date
    NVARCHAR payment_terms
    NUMERIC gst_percent
    VARCHAR currency
    NUMERIC freight_amount
    NUMERIC subtotal
    NUMERIC tax_amount
    NUMERIC grand_total
    NVARCHAR terms_notes
    VARCHAR status
    INTEGER submitted_by FK
    DATETIME submitted_at
    INTEGER approved_by FK
    DATETIME approved_at
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  vendor_quote_items {
    INTEGER id PK
    INTEGER quote_id FK
    INTEGER rfq_item_id FK
    INTEGER line_no
    NVARCHAR description
    NVARCHAR make
    NVARCHAR model
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_price
    NUMERIC amount
    INTEGER lead_time_days
    NVARCHAR remarks
  }
  purchase_order_items {
    INTEGER id PK
    INTEGER po_id FK
    INTEGER line_no
    VARCHAR item_code
    NVARCHAR description
    NVARCHAR make
    NVARCHAR model
    NUMERIC quantity
    VARCHAR unit
    NUMERIC unit_price
    NUMERIC amount
    VARCHAR hsn_code
    NVARCHAR remarks
  }
  stock_movements {
    INTEGER id PK
    VARCHAR movement_no
    INTEGER item_id FK
    INTEGER bin_id FK
    VARCHAR movement_type
    NUMERIC quantity
    NUMERIC unit_cost
    INTEGER order_id FK
    INTEGER po_id FK
    INTEGER job_card_id FK
    NVARCHAR reference
    NVARCHAR remarks
    INTEGER moved_by FK
    DATETIME moved_at
  }
  vendor_bills {
    INTEGER id PK
    VARCHAR bill_no
    VARCHAR vendor_ref_no
    DATETIME bill_date
    DATETIME due_date
    INTEGER vendor_id FK
    INTEGER po_id FK
    NUMERIC subtotal
    NUMERIC gst_percent
    NUMERIC tax_amount
    NUMERIC grand_total
    NUMERIC paid_amount
    VARCHAR status
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  item_serial_numbers {
    INTEGER id PK
    INTEGER item_id FK
    NVARCHAR serial_no
    VARCHAR status
    INTEGER supplier_id FK
    INTEGER purchase_order_id FK
    INTEGER purchase_order_item_id FK
    NVARCHAR grn_reference
    DATETIME received_date
    INTEGER received_by FK
    INTEGER customer_id FK
    INTEGER customer_invoice_id FK
    INTEGER dispatch_note_id FK
    INTEGER project_id FK
    DATETIME issued_date
    INTEGER issued_by FK
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
    DATETIME updated_at
  }
  vendor_payments {
    INTEGER id PK
    VARCHAR payment_no
    DATETIME payment_date
    INTEGER vendor_id FK
    INTEGER bill_id FK
    VARCHAR mode
    NVARCHAR reference
    NUMERIC amount
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
  }
  item_serial_events {
    INTEGER id PK
    INTEGER serial_id FK
    VARCHAR event_type
    VARCHAR reference_table
    INTEGER reference_id
    NVARCHAR notes
    INTEGER created_by FK
    DATETIME created_at
  }
  departments ||--o{ roles : "department_id"
  roles ||--o{ role_permissions : "role_id"
  departments ||--o{ users : "department_id"
  roles ||--o{ users : "role_id"
  users ||--o{ appraisal_cycles : "created_by"
  users ||--o{ attendance_month_locks : "unlocked_by"
  users ||--o{ attendance_month_locks : "locked_by"
  users ||--o{ backup_snapshots : "created_by"
  users ||--o{ customers : "created_by"
  users ||--o{ employees : "user_id"
  departments ||--o{ employees : "department_id"
  employees ||--o{ employees : "reporting_to_id"
  users ||--o{ employees : "created_by"
  users ||--o{ inventory_items : "created_by"
  users ||--o{ login_history : "user_id"
  users ||--o{ monthly_targets : "updated_by"
  users ||--o{ notifications : "target_user_id"
  users ||--o{ notifications : "actor_user_id"
  users ||--o{ qr_tokens : "created_by"
  users ||--o{ system_settings : "updated_by"
  users ||--o{ user_sessions : "user_id"
  users ||--o{ vendors : "created_by"
  users ||--o{ appraisal_forms : "finalized_by"
  employees ||--o{ appraisal_forms : "reporting_to_id"
  employees ||--o{ appraisal_forms : "employee_id"
  appraisal_cycles ||--o{ appraisal_forms : "cycle_id"
  users ||--o{ appraisal_forms : "manager_submitted_by"
  vendors ||--o{ assets : "vendor_id"
  users ||--o{ assets : "created_by"
  employees ||--o{ assets : "current_assignee_id"
  employees ||--o{ attendance_days : "employee_id"
  users ||--o{ attendance_days : "marked_by"
  users ||--o{ crm_leads : "owner_id"
  customers ||--o{ crm_leads : "converted_customer_id"
  users ||--o{ crm_leads : "created_by"
  users ||--o{ employee_documents : "uploaded_by"
  employees ||--o{ employee_documents : "employee_id"
  users ||--o{ leave_applications : "approved_by"
  employees ||--o{ leave_applications : "employee_id"
  leave_types ||--o{ leave_applications : "leave_type_id"
  leave_types ||--o{ leave_balances : "leave_type_id"
  employees ||--o{ leave_balances : "employee_id"
  users ||--o{ portal_users : "created_by"
  customers ||--o{ portal_users : "customer_id"
  customers ||--o{ projects : "customer_id"
  employees ||--o{ salary_slips : "employee_id"
  users ||--o{ salary_slips : "generated_by"
  appraisal_forms ||--o{ appraisal_goals : "form_id"
  users ||--o{ asset_assignments : "issued_by"
  employees ||--o{ asset_assignments : "employee_id"
  assets ||--o{ asset_assignments : "asset_id"
  users ||--o{ asset_assignments : "returned_to"
  employees ||--o{ asset_movements : "employee_id"
  users ||--o{ asset_movements : "moved_by"
  assets ||--o{ asset_movements : "asset_id"
  customers ||--o{ crm_enquiries : "customer_id"
  users ||--o{ crm_enquiries : "created_by"
  users ||--o{ crm_enquiries : "owner_id"
  crm_leads ||--o{ crm_enquiries : "lead_id"
  portal_users ||--o{ portal_sessions : "portal_user_id"
  customers ||--o{ sales_orders : "customer_id"
  users ||--o{ sales_orders : "created_by"
  users ||--o{ sales_orders : "sales_owner_id"
  users ||--o{ sales_orders : "approved_by"
  users ||--o{ sales_orders : "project_manager_id"
  projects ||--o{ sales_orders : "project_id"
  sales_orders ||--o{ amc_contracts : "order_id"
  users ||--o{ amc_contracts : "created_by"
  customers ||--o{ amc_contracts : "customer_id"
  sales_orders ||--o{ approval_history : "order_id"
  users ||--o{ approval_history : "action_by"
  users ||--o{ commissioning_reports : "approved_by"
  users ||--o{ commissioning_reports : "submitted_by"
  customers ||--o{ commissioning_reports : "customer_id"
  users ||--o{ commissioning_reports : "engineer_id"
  sales_orders ||--o{ commissioning_reports : "order_id"
  crm_enquiries ||--o{ crm_enquiry_items : "enquiry_id"
  sales_orders ||--o{ dispatch_notes : "order_id"
  customers ||--o{ dispatch_notes : "customer_id"
  users ||--o{ dispatch_notes : "created_by"
  document_categories ||--o{ documents : "category_code"
  sales_orders ||--o{ documents : "order_id"
  users ||--o{ documents : "created_by"
  sales_orders ||--o{ expense_claims : "order_id"
  users ||--o{ expense_claims : "user_id"
  users ||--o{ expense_claims : "approved_by"
  users ||--o{ expense_claims : "reimbursed_by"
  employees ||--o{ expense_claims : "employee_id"
  customers ||--o{ meeting_minutes : "customer_id"
  users ||--o{ meeting_minutes : "created_by"
  sales_orders ||--o{ meeting_minutes : "order_id"
  sales_orders ||--o{ order_assignments : "order_id"
  users ||--o{ order_assignments : "assigned_by"
  departments ||--o{ order_assignments : "department_id"
  sales_orders ||--o{ order_milestones : "order_id"
  users ||--o{ order_milestones : "updated_by"
  sales_orders ||--o{ order_status_history : "order_id"
  users ||--o{ order_status_history : "changed_by"
  crm_enquiries ||--o{ quotations : "enquiry_id"
  users ||--o{ quotations : "submitted_by"
  users ||--o{ quotations : "approved_by"
  users ||--o{ quotations : "created_by"
  sales_orders ||--o{ quotations : "converted_order_id"
  users ||--o{ quotations : "sales_owner_id"
  customers ||--o{ quotations : "customer_id"
  sales_orders ||--o{ sales_order_items : "order_id"
  sales_orders ||--o{ site_tasks : "order_id"
  users ||--o{ site_tasks : "created_by"
  users ||--o{ site_tasks : "assigned_to"
  users ||--o{ timesheets : "approved_by"
  sales_orders ||--o{ timesheets : "order_id"
  users ||--o{ timesheets : "user_id"
  customers ||--o{ warranty_certificates : "customer_id"
  users ||--o{ warranty_certificates : "created_by"
  sales_orders ||--o{ warranty_certificates : "order_id"
  amc_contracts ||--o{ amc_visits : "amc_id"
  users ||--o{ amc_visits : "engineer_id"
  users ||--o{ boqs : "approved_by"
  quotations ||--o{ boqs : "quotation_id"
  users ||--o{ boqs : "created_by"
  crm_enquiries ||--o{ boqs : "enquiry_id"
  customers ||--o{ boqs : "customer_id"
  sales_orders ||--o{ boqs : "order_id"
  users ||--o{ boqs : "submitted_by"
  sales_orders ||--o{ customer_invoices : "order_id"
  dispatch_notes ||--o{ customer_invoices : "dn_id"
  customers ||--o{ customer_invoices : "customer_id"
  users ||--o{ customer_invoices : "created_by"
  dispatch_notes ||--o{ dispatch_items : "dn_id"
  documents ||--o{ document_versions : "document_id"
  users ||--o{ document_versions : "uploaded_by"
  expense_claims ||--o{ expense_claim_items : "claim_id"
  meeting_minutes ||--o{ mom_actions : "mom_id"
  users ||--o{ mom_actions : "owner_id"
  users ||--o{ production_jobs : "created_by"
  sales_order_items ||--o{ production_jobs : "order_item_id"
  sales_orders ||--o{ production_jobs : "order_id"
  users ||--o{ production_jobs : "owner_id"
  users ||--o{ quotation_approval_history : "action_by"
  quotations ||--o{ quotation_approval_history : "quotation_id"
  quotations ||--o{ quotation_costing_lines : "quotation_id"
  quotations ||--o{ quotation_items : "quotation_id"
  portal_users ||--o{ service_tickets : "portal_user_id"
  users ||--o{ service_tickets : "created_by"
  customers ||--o{ service_tickets : "customer_id"
  sales_orders ||--o{ service_tickets : "order_id"
  users ||--o{ service_tickets : "assigned_to"
  amc_contracts ||--o{ service_tickets : "amc_id"
  customers ||--o{ bill_of_materials : "customer_id"
  boqs ||--o{ bill_of_materials : "boq_id"
  users ||--o{ bill_of_materials : "frozen_by"
  sales_orders ||--o{ bill_of_materials : "order_id"
  users ||--o{ bill_of_materials : "created_by"
  quotations ||--o{ bill_of_materials : "quotation_id"
  users ||--o{ boq_approval_history : "action_by"
  boqs ||--o{ boq_approval_history : "boq_id"
  boqs ||--o{ boq_items : "boq_id"
  customer_invoices ||--o{ customer_invoice_items : "invoice_id"
  customer_invoices ||--o{ customer_receipts : "invoice_id"
  users ||--o{ customer_receipts : "created_by"
  customers ||--o{ customer_receipts : "customer_id"
  users ||--o{ drawings : "sent_to_customer_by"
  users ||--o{ drawings : "recorded_by"
  users ||--o{ drawings : "created_by"
  sales_orders ||--o{ drawings : "order_id"
  users ||--o{ drawings : "submitted_by"
  boqs ||--o{ drawings : "boq_id"
  customers ||--o{ drawings : "customer_id"
  users ||--o{ drawings : "internal_approved_by"
  production_jobs ||--o{ production_stages : "job_id"
  users ||--o{ qa_reports : "created_by"
  sales_orders ||--o{ qa_reports : "order_id"
  users ||--o{ qa_reports : "submitted_by"
  production_jobs ||--o{ qa_reports : "job_id"
  users ||--o{ qa_reports : "approved_by"
  users ||--o{ rfqs : "created_by"
  boqs ||--o{ rfqs : "boq_id"
  customers ||--o{ rfqs : "customer_id"
  sales_orders ||--o{ rfqs : "order_id"
  vendors ||--o{ rfqs : "awarded_vendor_id"
  service_tickets ||--o{ service_ticket_updates : "ticket_id"
  users ||--o{ service_ticket_updates : "actor_user_id"
  portal_users ||--o{ service_ticket_updates : "actor_portal_user_id"
  boq_items ||--o{ bom_items : "boq_item_id"
  quotation_items ||--o{ bom_items : "quotation_item_id"
  vendors ||--o{ bom_items : "preferred_vendor_id"
  bill_of_materials ||--o{ bom_items : "bom_id"
  rfqs ||--o{ bom_items : "source_rfq_id"
  users ||--o{ drawing_history : "action_by"
  drawings ||--o{ drawing_history : "drawing_id"
  qa_reports ||--o{ qa_checkpoints : "report_id"
  rfqs ||--o{ rfq_items : "rfq_id"
  vendors ||--o{ rfq_vendors : "vendor_id"
  rfqs ||--o{ rfq_vendors : "rfq_id"
  service_tickets ||--o{ service_ticket_attachments : "ticket_id"
  portal_users ||--o{ service_ticket_attachments : "uploader_portal_id"
  users ||--o{ service_ticket_attachments : "uploader_user_id"
  service_ticket_updates ||--o{ service_ticket_attachments : "update_id"
  rfqs ||--o{ vendor_quotes : "rfq_id"
  users ||--o{ vendor_quotes : "captured_by"
  vendors ||--o{ vendor_quotes : "vendor_id"
  sales_orders ||--o{ purchase_orders : "order_id"
  users ||--o{ purchase_orders : "approved_by"
  vendors ||--o{ purchase_orders : "vendor_id"
  rfqs ||--o{ purchase_orders : "rfq_id"
  users ||--o{ purchase_orders : "submitted_by"
  vendor_quotes ||--o{ purchase_orders : "quote_id"
  users ||--o{ purchase_orders : "created_by"
  boqs ||--o{ purchase_orders : "boq_id"
  vendor_quotes ||--o{ vendor_quote_items : "quote_id"
  rfq_items ||--o{ vendor_quote_items : "rfq_item_id"
  purchase_orders ||--o{ purchase_order_items : "po_id"
  users ||--o{ stock_movements : "moved_by"
  purchase_orders ||--o{ stock_movements : "po_id"
  store_bins ||--o{ stock_movements : "bin_id"
  sales_orders ||--o{ stock_movements : "order_id"
  inventory_items ||--o{ stock_movements : "item_id"
  production_jobs ||--o{ stock_movements : "job_card_id"
  vendors ||--o{ vendor_bills : "vendor_id"
  users ||--o{ vendor_bills : "created_by"
  purchase_orders ||--o{ vendor_bills : "po_id"
  inventory_items ||--o{ item_serial_numbers : "item_id"
  customer_invoices ||--o{ item_serial_numbers : "customer_invoice_id"
  users ||--o{ item_serial_numbers : "issued_by"
  users ||--o{ item_serial_numbers : "created_by"
  projects ||--o{ item_serial_numbers : "project_id"
  users ||--o{ item_serial_numbers : "received_by"
  customers ||--o{ item_serial_numbers : "customer_id"
  purchase_order_items ||--o{ item_serial_numbers : "purchase_order_item_id"
  dispatch_notes ||--o{ item_serial_numbers : "dispatch_note_id"
  purchase_orders ||--o{ item_serial_numbers : "purchase_order_id"
  vendors ||--o{ item_serial_numbers : "supplier_id"
  users ||--o{ vendor_payments : "created_by"
  vendors ||--o{ vendor_payments : "vendor_id"
  vendor_bills ||--o{ vendor_payments : "bill_id"
  item_serial_numbers ||--o{ item_serial_events : "serial_id"
  users ||--o{ item_serial_events : "created_by"
```
