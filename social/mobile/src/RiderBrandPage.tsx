import React, { useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from './styles';
import { BrandMark } from './BrandMark';
import { useSocialAccount } from './SocialAuthGate';
import type { RiderAccountClient } from './authClient';
import { brandPosts, brandReels, brandStories } from './brandEditorial';
type Tab = 'Posts' | 'Reels' | 'Stories';
type EditorialPost = (typeof brandPosts)[number];

const homeEditorial = brandPosts.slice(0, 2);
type OfficialPage = Awaited<ReturnType<RiderAccountClient['officialSocialPage']>>;

function useOfficialPage() {
  const { client } = useSocialAccount();
  const [page, setPage] = useState<OfficialPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    void client.officialSocialPage().then(value => {
      if (alive) { setPage(value); setFailed(false); }
    }, () => { if (alive) { setPage(null); setFailed(true); } });
    return () => { alive = false; };
  }, [client, attempt]);
  return { page, failed, retry: () => setAttempt(value => value + 1) };
}

function OfficialPosts({ posts }: { posts: OfficialPage['posts'] }) {
  return <View style={{ gap: 12 }} testID="official-social-posts">
    {posts.map(post => {
      const asset = brandPosts.find(item => item.id === post.asset);
      return <View key={post.id} style={[s.card, { padding: 12, gap: 9 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <BrandMark size={30}/>
          <Text style={{ color: C.ink, fontWeight: '800' }}>Rider Comms</Text>
          <Text style={s.small}>Official</Text>
        </View>
        {asset ? <Image source={asset.image} accessibilityLabel={asset.alt} resizeMode="cover"
          style={{ width: '100%', aspectRatio: 4 / 5, borderRadius: 8 }}/> : null}
        <Text style={s.body}>{post.caption}</Text>
        {asset ? <Text style={s.small}>{asset.credit}</Text> : null}
        <Text style={s.small}>{new Date(post.publishedAt).toLocaleDateString()}</Text>
      </View>;
    })}
  </View>;
}

export function RiderBrandFeed({ onOpen }: { onOpen: () => void }) {
  const { page } = useOfficialPage();
  return <View testID="home-starter-feed">
    {page?.posts.length ? <OfficialPosts posts={page.posts.slice(0, 2)}/> : null}
    {homeEditorial.map(post => <View key={post.id}
      style={{ borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 14 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={'Visit Rider Comms for ' + post.title}
        onPress={onOpen} style={{ minHeight: 54, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <BrandMark size={34}/>
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={{ color: C.ink, fontWeight: '800', fontSize: 14 }}>Rider Comms</Text>
          <Text style={s.small}>@ridercomms</Text>
        </View>
        <Ionicons name="chevron-forward" size={17} color={C.muted}/>
      </Pressable>
      <View style={{ width: '100%', aspectRatio: 1.15, overflow: 'hidden', backgroundColor: post.tone }}>
        <Image source={post.image} accessibilityLabel={post.alt} resizeMode="cover"
          style={{ width: '100%', height: '100%' }}/>
      </View>
      <View style={{ paddingHorizontal: 14, paddingTop: 11, gap: 5 }}>
        <Text style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>
          <Text style={{ fontWeight: '800' }}>Rider Comms</Text>{'  '}{post.caption}
        </Text>
        <Text style={s.small}>{post.credit}</Text>
      </View>
    </View>)}
  </View>;
}

export function RiderBrandPage({onBack,onStory,onReel}:{
  onBack:()=>void;onStory:()=>void;onReel:(id:string)=>void;
}) {
  const [tab,setTab]=useState<Tab>('Posts');
  const { page, failed, retry } = useOfficialPage();
  const [detail,setDetail]=useState<EditorialPost|null>(null);
  const back=<Pressable accessibilityRole="button" accessibilityLabel={detail?'Back to Rider Comms page':'Close Rider Comms page'}
    onPress={detail?()=>setDetail(null):onBack} style={{flexDirection:'row',alignItems:'center',
      gap:9,minHeight:44}}>
    <Ionicons name="chevron-back" size={23} color={C.ink}/>
    <Text style={{color:C.ink,fontWeight:'800'}}>Rider Comms</Text>
  </Pressable>;
  if(detail) return <View testID="brand-post-detail" style={{gap:12,paddingBottom:35}}>
    {back}
    <Image accessibilityLabel={detail.alt} source={detail.image}
      resizeMode="cover" style={{width:'100%',aspectRatio:4/5,borderRadius:12,
        backgroundColor:detail.tone}}/>
    <Text style={{color:C.ink,fontSize:19,fontWeight:'900'}}>{detail.title}</Text>
    <Text style={[s.body,{lineHeight:21}]}>{detail.caption}</Text>
    <Text style={[s.small,{lineHeight:17}]}>Photo: {detail.credit}</Text>
  </View>;
  const tabs:{name:Tab;icon:React.ComponentProps<typeof Ionicons>['name']}[]=[
    {name:'Posts',icon:'grid-outline'},{name:'Reels',icon:'play-outline'},
    {name:'Stories',icon:'ellipse-outline'}];
  return <View testID="rider-comms-brand-page" style={{gap:15,paddingBottom:25}}>
    {back}
    <View style={{flexDirection:'row',alignItems:'center',gap:15}}>
      <BrandMark size={82} ring/>
      <View style={{flex:1,gap:5}}>
        <Text style={{color:C.ink,fontSize:23,fontWeight:'900',letterSpacing:-0.5}}>Rider Comms</Text>
        <Text style={[s.small,{fontSize:12}]}>@ridercomms</Text>
      </View>
    </View>
    <Text style={[s.body,{lineHeight:21}]}>{page?.bio ?? 'For the ride. Cars, motorcycles and cycling in one place.'}</Text>
    {failed ? <Pressable accessibilityRole="button" onPress={retry} style={s.ghost}><Text style={s.ghostText}>Retry official updates</Text></Pressable> : null}
    <View style={{flexDirection:'row',gap:10}}>
      <Pressable accessibilityRole="button" accessibilityLabel="View Rider Comms stories"
        onPress={onStory} style={[s.cta,{flex:1,minHeight:46,borderRadius:12}]}>
        <Text style={s.ctaText}>Stories</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="View Rider Comms Reels"
        onPress={()=>onReel(brandReels[0].id)}
        style={[s.ghost,{flex:1,minHeight:46,borderRadius:12}]}>
        <Text style={s.ghostText}>Reels</Text>
      </Pressable>
    </View>
    <View accessibilityRole="tablist" accessibilityLabel="Rider Comms content" style={{flexDirection:'row',borderBottomWidth:1,borderColor:C.border}}>
      {tabs.map(item=><Pressable key={item.name} accessibilityRole="tab"
        accessibilityLabel={'Rider Comms '+item.name}
        aria-selected={tab===item.name} onPress={()=>setTab(item.name)}
        style={{flex:1,height:51,alignItems:'center',justifyContent:'center',
          borderBottomWidth:2,borderBottomColor:tab===item.name?C.ink:'transparent'}}>
        <Ionicons name={item.icon} size={24} color={tab===item.name?C.ink:C.muted}/>
      </Pressable>)}
    </View>
    {tab === 'Posts' && page?.posts.length ? <OfficialPosts posts={page.posts}/> : null}
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:3}}>
      {tab==='Posts'&&brandPosts.map(item=><Pressable key={item.id}
        accessibilityRole="button" accessibilityLabel={'View editorial photo '+item.title}
        onPress={()=>setDetail(item)} style={{width:'32.7%',aspectRatio:3/4,
          backgroundColor:item.tone}}>
        <Image source={item.image} resizeMode="cover" accessibilityLabel={item.alt}
          style={{width:'100%',height:'100%'}}/>
      </Pressable>)}
      {tab==='Reels'&&brandReels.map(item=><Pressable key={item.id}
        accessibilityRole="button" accessibilityLabel={'View editorial Reel '+item.title}
        onPress={()=>onReel(item.id)} style={{width:'49%',aspectRatio:3/4,
          backgroundColor:item.theme}}>
        <Image source={{uri:item.imageUrl}} accessibilityLabel={item.title}
          resizeMode="cover" style={{width:'100%',height:'100%'}}/>
        <View style={{position:'absolute',bottom:0,left:0,right:0,
          backgroundColor:'#000000AA',padding:8,flexDirection:'row',gap:6}}>
          <Ionicons name="play-outline" size={18} color="#FFFFFF"/>
          <Text style={{color:'#FFFFFF',fontSize:11,flex:1}}>{item.title}</Text>
        </View>
      </Pressable>)}
      {tab==='Stories'&&brandStories.map(item=><Pressable key={item.id}
        accessibilityRole="button" accessibilityLabel={'View editorial story '+item.category}
        onPress={onStory} style={{width:'32.7%',aspectRatio:3/4,backgroundColor:item.color}}>
        <Image source={{uri:item.imageUrl}} accessibilityLabel={item.category}
          resizeMode="cover" style={{width:'100%',height:'100%'}}/>
      </Pressable>)}
    </View>
    <Text style={[s.small,{fontSize:11,lineHeight:17}]}>
      First-party showcase using licensed photos and videos.
      These aren't live user posts, genuine events or published Reels.
    </Text>
  </View>;
}
