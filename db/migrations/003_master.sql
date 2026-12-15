-- A master account (demo and testing only) can step into any account of its own
-- workplace without that person's password. Only the seed script sets this.
alter table users add column is_master boolean not null default false;
