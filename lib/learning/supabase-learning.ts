import { cache } from "react";
import { auth } from "@clerk/nextjs/server";
import { createClient } from "@supabase/supabase-js";

const getRequestAccessToken = cache(async () => {
  const { getToken } = await auth();
  return getToken();
});

export const createLearningSupabaseClient = cache(async () => {
  const token = await getRequestAccessToken();

  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      accessToken: async () => token,
    },
  );
});