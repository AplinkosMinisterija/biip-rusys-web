import { Columns } from '@aplinkosministerija/design-system';
import { useMediaQuery } from '@material-ui/core';
import { isEmpty, isEqual } from 'lodash';
import { useCallback, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import Cookies from 'universal-cookie';
import { default as api } from '../api';
import { useAppDispatch, useAppSelector } from '../state/hooks';
import { actions as tenantAction } from '../state/tenant/reducer';
import { actions as userAction } from '../state/user/reducer';
import { actions } from '../state/users/reducer';
import { device } from '../styles';
import { SpeciesCriteria, Tenant, User } from '../types';
import {
  CLASSIFIER_STALE_TIME,
  EMPTY_SPECIES_CRITERIA,
  EvartaiProvider,
  ServerErrorCodes,
} from './constants';
import {
  handleErrorFromServerToast,
  handleIsTenantOwner,
  handleIsTenantUser,
  sortDesktop,
  sortMobile,
} from './functions';
import { clearCookies, emptyUser, handleSetProfile } from './loginFunctions';
import { filteredRoutes } from './routes';

const cookies = new Cookies();
const MAP_TOKEN_INVALIDATION_COOLDOWN_MS = 30000;

export const useFilteredRoutes = () => {
  return filteredRoutes(useGetCurrentProfile());
};

export const useSpeciesCriteria = (
  speciesId?: number,
): { criteria: SpeciesCriteria; failed: boolean } => {
  const { data, isError } = useQuery(
    ['speciesCriteria', speciesId],
    () => api.getSpeciesCriteria(Number(speciesId)),
    {
      onError: () => {
        handleErrorFromServerToast();
      },
      enabled: !!speciesId,
      staleTime: CLASSIFIER_STALE_TIME,
      retry: false,
    },
  );

  return {
    // A rolling deploy still serves responses without `stages`, and every reader spreads it.
    criteria: data ? { ...data, stages: data.stages ?? [] } : EMPTY_SPECIES_CRITERIA,
    // A failed lookup looks exactly like "no criterion", which would save a protected species unsigned.
    failed: !!speciesId && isError,
  };
};

export const useGetCurrentProfile = () => {
  const profiles = useAppSelector((state) => state.user.userData.profiles);
  const profileId = cookies.get('profileId');

  return profiles?.find((profile) => profile.id?.toString() === profileId?.toString());
};

export const useMapToken = () => {
  const queryClient = useQueryClient();
  const [mapToken, setMapToken] = useState(cookies.get('mapToken'));
  const invalidationInProgress = useRef(false);
  const lastInvalidationAt = useRef(0);

  const { data, isFetching } = useQuery(['mapToken'], () => api.getMapToken(), {
    onError: () => {
      handleErrorFromServerToast();
    },
    onSuccess: ({ token, expires }) => {
      if (!token) return;

      cookies.set('mapToken', `${token}`, {
        path: '/',
        expires: new Date(expires),
      });
      setMapToken(`${token}`);
    },
    enabled: !mapToken,
    retry: false,
    // A refetch unmounts the map iframe, and a user without approved requests never gets a token to stop it.
    refetchOnWindowFocus: false,
  });

  const invalidateMapToken = useCallback(async () => {
    const now = Date.now();

    if (
      invalidationInProgress.current ||
      now - lastInvalidationAt.current < MAP_TOKEN_INVALIDATION_COOLDOWN_MS
    ) {
      return;
    }

    invalidationInProgress.current = true;
    lastInvalidationAt.current = now;

    try {
      cookies.remove('mapToken', { path: '/' });
      setMapToken(undefined);
      queryClient.setQueryData(['mapToken'], undefined);
      await queryClient.invalidateQueries(['mapToken']);
    } finally {
      invalidationInProgress.current = false;
    }
  }, [queryClient]);

  return {
    mapToken: mapToken || data?.token,
    isFetching,
    invalidateMapToken,
  };
};

export const useIsTenantUser = () => {
  return handleIsTenantUser(useGetCurrentProfile());
};

export const useIsTenantOwner = () => {
  return handleIsTenantOwner(useGetCurrentProfile());
};

export const useGetSortedColumns = (columns: Columns) => {
  const isMobile = useMediaQuery(device.mobileL);

  return Object.keys(columns)
    .sort((key, key2) =>
      isMobile ? sortMobile(columns, key, key2) : sortDesktop(columns, key, key2),
    )
    .reduce((obj, key) => {
      obj[key] = columns[key];
      return obj;
    }, {});
};

export const useUsers = () => {
  const users = useAppSelector((state) => state.users.list);
  const isTenantUser = useIsTenantUser();
  const dispatch = useAppDispatch();

  useQuery(['users'], () => api.getAllTenantUsers(), {
    onError: () => {
      handleErrorFromServerToast();
    },
    onSuccess: (list) => {
      dispatch(actions.setUsers(list));
    },
    enabled: isEmpty(users) || isTenantUser,
  });

  return users || [];
};

export const useShowDeleteRequestTab = () => {
  const [showDeletedRequestTab, setShowDeletedRequestTab] = useState(false);

  useQuery(['showDeletedRequestTab'], () => api.getDeletedRequests({}), {
    onError: () => {
      handleErrorFromServerToast();
    },
    onSuccess: (data) => {
      setShowDeletedRequestTab(!isEmpty(data?.rows || []));
    },
  });

  return showDeletedRequestTab;
};

export const useEGatesSign = (provider?: EvartaiProvider) => {
  const { mutateAsync, isLoading } = useMutation(() => api.eGatesSign(provider), {
    onError: () => {
      handleErrorFromServerToast();
    },
    onSuccess: ({ url }) => {
      window.location.replace(url);
    },
    retry: false,
  });

  return { isLoading, mutateAsync };
};

export const useUserInfo = () => {
  const dispatch = useAppDispatch();
  const token = cookies.get('token');

  const { isLoading } = useQuery([token], () => api.getUserInfo(), {
    onError: ({ response }: any) => {
      if (isEqual(response.status, ServerErrorCodes.NO_PERMISSION)) {
        clearCookies();
        dispatch(userAction.setUser(emptyUser));

        return;
      }

      return handleErrorFromServerToast();
    },
    onSuccess: (data: User) => {
      if (data) {
        handleSetProfile(data.profiles);
        dispatch(userAction.setUser({ userData: data, loggedIn: true }));
      }
    },
    retry: false,
    enabled: !!token,
  });

  return { isLoading };
};

export const useTenantInfoMutation = () => {
  const dispatch = useAppDispatch();
  const loggedIn = useAppSelector((state) => state?.user?.loggedIn);
  const profileId = cookies.get('profileId');

  const { isLoading } = useQuery(
    ['tenant', loggedIn, profileId],
    () => api.getTenantInfo(profileId),
    {
      onError: () => {
        handleErrorFromServerToast();
      },
      onSuccess: ({ name, code, phone, email, id }: Tenant) => {
        dispatch(tenantAction.setTenant({ id, name, code, phone, email }));
      },
      retry: false,
      enabled: loggedIn && !isNaN(profileId),
    },
  );

  return { isLoading };
};

export const useLogoutMutation = () => {
  const dispatch = useAppDispatch();

  const { mutateAsync } = useMutation(() => api.logout(), {
    onError: () => {
      handleErrorFromServerToast();
    },
    onSuccess: () => {
      clearCookies();
      dispatch(userAction.setUser(emptyUser));
    },
  });

  return { mutateAsync };
};
