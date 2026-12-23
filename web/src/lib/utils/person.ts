import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { PersonUpdateStrategy, type PersonResponseDto, type PersonUpdateDto } from '@immich/sdk';
import { t } from 'svelte-i18n';
import { derived } from 'svelte/store';
import { normalizeSearchString } from './string-utils';

export const searchNameLocal = (
  name: string,
  people: PersonResponseDto[],
  slice: number,
  personId?: string,
): PersonResponseDto[] => {
  const normalizedName = normalizeSearchString(name);
  return name.includes(' ')
    ? people
        .filter((person: PersonResponseDto) => {
          return personId
            ? normalizeSearchString(person.name).startsWith(normalizedName) && person.id !== personId
            : normalizeSearchString(person.name).startsWith(normalizedName);
        })
        .slice(0, slice)
    : people
        .filter((person: PersonResponseDto) => {
          const nameParts = (person.name ?? '').split(' ');
          return personId
            ? nameParts.some((splitName) => normalizeSearchString(splitName).startsWith(normalizedName)) &&
                person.id !== personId
            : nameParts.some((splitName) => normalizeSearchString(splitName).startsWith(normalizedName));
        })
        .slice(0, slice);
};

/** Concatenated pages can overlap when the list shifts between requests; keeps the first occurrence of each id. */
export const uniquePeople = (people: PersonResponseDto[]): PersonResponseDto[] => {
  const seen = new Set<string>();
  return people.filter(({ id }) => !seen.has(id) && !!seen.add(id));
};

/** A person counts as named once the name has something other than whitespace. */
export const isNamed = (person: Pick<PersonResponseDto, 'name'>) => !!person.name?.trim();

/** Drops people who already have a name. */
export const withoutNamedPeople = (people: PersonResponseDto[]): PersonResponseDto[] =>
  people.filter((person) => !isNamed(person));

export const getPersonNameWithHiddenValue = derived(t, ($t) => {
  return (name: string | null, isHidden: boolean) =>
    $t('person_hidden', { values: { name: name ?? '', hidden: isHidden } });
});

export const withUpdateStrategy = (dto: PersonUpdateDto): PersonUpdateDto =>
  authManager.preferences.people?.updateStrategy === PersonUpdateStrategy.Self
    ? { ...dto, userId: authManager.user.id }
    : dto;
