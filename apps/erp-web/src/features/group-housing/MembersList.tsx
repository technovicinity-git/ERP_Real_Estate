'use client';
// Members (menu Group housing ▸ Members, P5b-03): the generic list of `group_housing.member`;
// "New" opens the registration (a person is registered once — duplicate check on phone/NID).
import { EntityListPage } from '../metadata/EntityListPage';

export function MembersList() {
  return <EntityListPage entityKey="group_housing.member" newHref="/group-housing/members/new" />;
}
