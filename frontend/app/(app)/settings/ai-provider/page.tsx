"use client";

import { useState } from "react";

import { CapabilitiesTab } from "@/components/assistant-settings/capabilities-tab";
import { DatabaseTab } from "@/components/assistant-settings/database-tab";
import { EvalTab } from "@/components/assistant-settings/eval-tab";
import { MemberMemoryTab } from "@/components/assistant-settings/member-memory-tab";
import { ReviewTab } from "@/components/assistant-settings/review-tab";
import { PromptsTab } from "@/components/assistant-settings/prompts-tab";
import { SkillsTab } from "@/components/assistant-settings/skills-tab";
import { UsageTab } from "@/components/assistant-settings/usage-tab";
import { ProviderTab } from "@/components/assistant-settings/provider-tab";
import { TenantsTab } from "@/components/assistant-settings/tenants-tab";
import { OAuthPolicyCard } from "@/components/assistant-settings/oauth-policy-card";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useWhoAmI } from "@/lib/hooks";
import { useFeature } from "@/lib/license";
import { DEFAULT_TENANT } from "@/lib/settings-navigation";
import { t } from "@/lib/assistant/text";


export default function AiProviderPage() {
  const { locale: uiLocale } = useLocale();
  const tenantId = useWhoAmI().data?.tenant_id;


  const operator = tenantId === DEFAULT_TENANT;

  const review = useFeature("assistant_admin");
  const [picked, setTab] = useState<string | null>(null);
  const tab = picked ?? (operator ? "provider" : "prompts");
  return (
    <>
      <PageHeader
        title={translate("host:m_5767e205d56b")}
        description={translate("host:m_d1354a8c2c1c")}
      />
      {tenantId === undefined ? null : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            {operator ? <TabsTrigger value="provider">{t.tabProvider()}</TabsTrigger> : null}
            {operator ? <TabsTrigger value="tenants">{t.tabTenants()}</TabsTrigger> : null}
            <TabsTrigger value="prompts">{t.tabPrompts()}</TabsTrigger>
            <TabsTrigger value="skills">{t.tabSkills()}</TabsTrigger>
            <TabsTrigger value="capabilities">{t.tabCapabilities()}</TabsTrigger>
            {review ? <TabsTrigger value="review">{t.tabReview()}</TabsTrigger> : null}
            {review ? <TabsTrigger value="member-memory">{t.tabMemberMemory()}</TabsTrigger> : null}
            {review ? <TabsTrigger value="eval">{t.tabEval()}</TabsTrigger> : null}
            <TabsTrigger value="usage">{t.tabUsage()}</TabsTrigger>

            {operator ? null : (
              <TabsTrigger value="oauth-policy">{translate("host:m_09a1b407cfd4")}</TabsTrigger>
            )}
            {operator ? <TabsTrigger value="database">{t.tabDatabase()}</TabsTrigger> : null}
          </TabsList>
          {operator ? (
            <TabsContent value="provider">
              <ProviderTab />
            </TabsContent>
          ) : null}
          {operator ? (
            <TabsContent value="tenants">
              <TenantsTab />
            </TabsContent>
          ) : null}
          <TabsContent value="prompts">
            <PromptsTab />
          </TabsContent>
          <TabsContent value="skills">
            <SkillsTab scope="tenant" />
          </TabsContent>
          <TabsContent value="capabilities">
            <CapabilitiesTab />
          </TabsContent>
          <TabsContent value="review">
            <ReviewTab />
          </TabsContent>
          <TabsContent value="member-memory">
            <MemberMemoryTab />
          </TabsContent>
          <TabsContent value="eval">
            <EvalTab />
          </TabsContent>
          <TabsContent value="usage">
            <UsageTab />
          </TabsContent>
          {operator ? null : (
            <TabsContent value="oauth-policy">
              <OAuthPolicyCard />
            </TabsContent>
          )}
          {operator ? (
            <TabsContent value="database">
              <DatabaseTab />
            </TabsContent>
          ) : null}
        </Tabs>
      )}
    </>
  );
}
